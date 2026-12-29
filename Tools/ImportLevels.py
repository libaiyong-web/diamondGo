from pathlib import Path as P
from collections import Counter
import json,zipfile,shutil,uuid
root=P(__file__).resolve().parents[1]
out=root/'assets/resources/03_Textures/FirstStage'
source=next((root/'ArtSource/Official').glob('*资源'))
z=zipfile.ZipFile(root/'ArtSource/Official/Levels.zip')
def put(path,content,model):
 if path.exists():
  assert path.read_bytes()==content or (path.suffix=='.json' and json.loads(path.read_bytes())==json.loads(content)),path
  return
 s=model.with_name(model.name+'.meta').read_text()
 new=str(uuid.uuid5(uuid.NAMESPACE_URL,'diamond-go/'+str(path.relative_to(root))))
 meta=s.replace(json.loads(s)['uuid'],new).replace('"'+model.stem+'"','"'+path.stem+'"')
 path.with_name(path.name+'.meta').write_text(meta)
 path.write_bytes(content)
colors=set(); special=Counter()
for i in range(1,101):
 name=f'stage{i}.json'; raw=z.read('Levels/'+name);d=json.loads(raw)
 for k in ['grid','jewel']:
  assert len(d[k])==d['height'] and all(len(row)==d['width'] for row in d[k]),i
 g,j=[sum(d[k],[]) for k in ['grid','jewel']]
 assert Counter(g)==Counter(j) and all(bool(x)==bool(y) for x,y in zip(g,j)) and g!=j,i
 colors.update(g);special.update(k for k in ('item01','item02','item03','item04') if d.get(k))
 put(out/name,raw,out/'stage3.json')
for i in sorted(colors-{0}):
 for folder,t in [('Tiles','Tile_{}'),('Gems','Block_{}'),('Placed','Block_{}_Collapsed'),('Trays','plate_{}'),('Trays','{}')]:
  name=t.format(f'{i:02}')+'.png';template=t.format('09')+'.png'
  f=next(source.glob('03*/*/'+name))
  put(out.parent/folder/name,f.read_bytes(),out.parent/folder/template)
print('100 levels',sorted(colors),special)
for name in ['GlassCover_Frost_261218','GlassCover_Label_261218','img_bolizhao_kuang','g_light','com_img_grass_block']:
 f=next(source.rglob(name+'.png'))
 put(out.parent/'Obstacles'/f.name,f.read_bytes(),out.parent/'Obstacles/RoundedIceTexture.png')
