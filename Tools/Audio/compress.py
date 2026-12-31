import zipfile,pathlib as p,base64,json,subprocess,csv,hashlib
root=p.Path(__file__).resolve().parents[2]
ff=next((root/'Tools/Audio/bin/imageio_ffmpeg/binaries').glob('ffmpeg-*'))
z=zipfile.ZipFile(root/'ArtSource/Audio/DiamondGo_主流程音效.zip')
out=root/'ArtSource/Audio/mp3';out.mkdir(exist_ok=True)
rows=list(csv.reader(z.read(next(f for f in z.namelist() if f.endswith('.csv'))).decode('utf-8-sig').splitlines()))[1:]
names='ui_click_01 level_start_fresh fall_hit_01 diamond_place_correct diamond_invalid glass_break grass_break ice_break ingame_good ingame_great ingame_perfect ingame_excellent ingame_fantasic ingame_unbelievelble level_pass_fresh ingame_level_complete level_failed'.split()
bank={};orig=size=0
for row in rows:
 name=row[1][:-4];wav=z.read(next(f for f in z.namelist() if f.endswith('/'+row[1])))
 assert hashlib.sha256(wav).hexdigest()==row[-1]
 dest=out/(name+'.mp3')
 subprocess.run([str(ff),'-loglevel','error','-y','-i','pipe:0','-ac','1','-ar','24000','-codec:a','libmp3lame','-b:a','48k','-map_metadata','-1',str(dest)],input=wav,check=True)
 if name in names:
  data=dest.read_bytes();orig+=len(wav);size+=len(data)
  bank[name]=base64.b64encode(data).decode()
assert set(names)==set(bank)
cheer=root/'assets/resources/08_Audio/ingame_cheer.wav'
dest=out/'ingame_cheer.mp3'
subprocess.run([str(ff),'-loglevel','error','-y','-i',str(cheer),'-ac','1','-ar','24000','-codec:a','libmp3lame','-b:a','48k','-map_metadata','-1',str(dest)],check=True)
bank['ingame_cheer']=base64.b64encode(dest.read_bytes()).decode()
orig+=cheer.stat().st_size
size+=dest.stat().st_size
warning=(root/'assets/resources/08_Audio/warning.mp3').read_bytes()
bank['warning']=base64.b64encode(warning).decode()
orig+=len(warning)
size+=len(warning)
print(len(rows),len(bank),orig,size)
(root/'assets/resources/08_Audio/DiamondSfx.json').write_text(json.dumps(bank,separators=(',',':')))
