"""Import company platform batch ZIP(s) without modifying the exported bytes."""
import argparse, datetime, hashlib, io, json, re, zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
rules = json.loads((root/'Tools/delivery_names.json').read_text())
channels = set(rules['channels'].values())
def sha(data):
    return hashlib.sha256(data).hexdigest()

def payload(data, level):
    if re.findall(rb'CustomGameData\.levelId\s*=\s*(\d+)', data) != [str(level).encode()]:
        raise ValueError(f'levelId mismatch: {level}')
    chunks = re.findall(rb'window\.__adapter_zip__\s*\+?=\s*"([A-Za-z0-9+/=]+)"',data)
    if not chunks:
        raise ValueError('no adapter payload')
    return sha(b''.join(chunks))

def clean_delivery(folder):
    # Only remove known generated metadata; never delete unfamiliar files.
    for path in folder.rglob('*'):
        if path.name in ('.DS_Store', '.SHA256SUMS') and path.is_file():
            path.unlink()
    hidden = [str(path) for path in folder.rglob('.*')]
    if hidden:
        raise ValueError('交付目录存在隐藏项，请检查: ' + ', '.join(hidden))

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('source',type=Path)
    ap.add_argument('archives', nargs='+',type=Path)
    ap.add_argument('--date',default=datetime.date.today().strftime('%y%m%d'))
    args=ap.parse_args()
    datetime.datetime.strptime(args.date,'%y%m%d')
    if not re.fullmatch('[0-9]{6}',args.date):
        ap.error('date YYMMDD')
    out=root/'build/四渠道'/args.date
    sources={}
    for file in args.source.glob('DiamondGo-L???.html'):
        i=int(file.stem[-3:])
        if not 1<=i<=100:raise ValueError(file)
        sources[i]=payload(file.read_bytes(),i)
    if not sources: raise ValueError('缺少通用源文件')
    entries={}
    for archive in args.archives:
        with zipfile.ZipFile(archive) as z:
            for member in z.infolist():
                if member.is_dir():continue
                name=Path(member.filename).name
                match=re.fullmatch(r'DiamondGo-L(\d{3})_(\w+)\.(html|zip)',name)
                if not match:raise ValueError(name)
                n,c,ext=match.groups()
                i=int(n)
                if c not in channels or ext!=('zip' if c in ('Google','Mintegral') else 'html'):
                    raise ValueError(name)
                raw=z.read(member)
                html=raw
                if ext=='zip':
                    with zipfile.ZipFile(io.BytesIO(raw)) as inner:
                        if inner.namelist()!=['index.html']:raise ValueError(name)
                        html=inner.read('index.html')
                if payload(html,i)!=sources[i] or f'pm:download-platform:{c}:start'.encode() not in html:
                    raise ValueError('channel or resources mismatch: '+name)
                fields={**rules['defaults'],**rules['levels'][str(i)]}
                filename=rules['template'].format(**fields,date=args.date,channel=c,ext=ext)
                if len(filename)>100 or Path(filename).name!=filename:raise ValueError(filename)
                group=fields['demand']
                if not re.fullmatch(r'[A-Za-z0-9_-]+',group): raise ValueError('实际需求编号无效')
                p=out/group/f'L{n}'/filename
                digest=sha(raw)
                if (p.exists() and sha(p.read_bytes())!=digest) or (p in entries and entries[p]!=digest):
                    raise ValueError('conflicting file: '+str(p))
                p.parent.mkdir(parents=True,exist_ok=True)
                if not p.exists():
                    with p.open('xb') as f:f.write(raw)
                if sha(p.read_bytes())!=digest:raise IOError(p)
                entries[p]=digest
    if not entries: raise ValueError('无渠道成品')
    clean_delivery(out)
    print(out,len(entries),'verified')
if __name__=='__main__':main()
