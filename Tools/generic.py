import argparse, hashlib, json, re, subprocess, tempfile
from pathlib import Path
import level_pack as lp
root=lp.ROOT

def export(n,batch):
    rec=root/f'build/.记录/generic/L{n:03}'
    rec.mkdir(parents=True,exist_ok=True)
    target=batch/f'DiamondGo-L{n:03}.html'
    with tempfile.TemporaryDirectory(prefix='.DiamondGoPack.',dir=root.parent) as tmp:
        dst=Path(tmp)
        colors=lp.stage(dst,n)
        print(n,colors,flush=True)
        web=lp.build(dst,rec/'creator.log')
        cfg=rec/'config.json'
        cfg.write_text(json.dumps({'CustomGameData':{'levelId':n}}))
        subprocess.run(['node',root/'Tools/package-adapter.cjs',web,target,cfg],check=True)
    manifest=rec/'manifest.json'
    target.with_suffix('.manifest.json').replace(manifest)
    if target.stat().st_size>=5_000_000:
        raise ValueError(f'{target.name}: {target.stat().st_size} bytes >= 5000000; inspect {manifest}')
    subprocess.run(["node",root/"Tools/qa/generic.cjs",target],check=True)
    digest=hashlib.sha256(target.read_bytes()).hexdigest()
    if digest!=lp.read(manifest)['sha256']: raise ValueError('SHA256 mismatch')
    (rec/'SHA256.txt').write_text(f'{digest}  {target.name}\n')
    return target

def parse(spec):
    ids=[]
    for part in spec.split(','):
        if not re.fullmatch(r'\d+(?:-\d+)?',part): raise ValueError(part)
        a,_,b=part.partition('-')
        if not 1<=int(a)<=int(b or a)<=100: raise ValueError('1–100')
        ids.extend(range(int(a),int(b or a)+1))
    return list(dict.fromkeys(ids))

if __name__=='__main__':
    p=argparse.ArgumentParser()
    g=p.add_mutually_exclusive_group()
    g.add_argument('--levels')
    g.add_argument('--all',action='store_true')
    args=p.parse_args()
    ids=parse('1-100' if args.all else args.levels or str(lp.scene_level()))
    out=root/'build/通用HTML'
    out.mkdir(parents=True,exist_ok=True)
    for f in out.iterdir():
        if f.name=='.DS_Store' or f.name.startswith('._'): f.unlink()
        elif not re.fullmatch(r'DiamondGo-L(?:00[1-9]|0[1-9]\d|100)\.html',f.name) or not f.is_file() or f.is_symlink():
            raise ValueError(f'非交付文件，请先移出: {f}')
    with tempfile.TemporaryDirectory(prefix='DiamondGo-export-',dir=out.parent) as tmp:
        files=[export(n,Path(tmp)) for n in ids]
        for f in files: f.replace(out/f.name)
