from pathlib import Path
import json,uuid,base64,sys
root=Path(__file__).resolve().parents[1]/'assets'
out=root/'LevelPreviews'
frames={}
for p in (root/'resources/03_Textures').rglob('*.png.meta'):
 for m in json.loads(p.read_text())['subMetas'].values():
  if m['importer']=='sprite-frame':frames[p.name[:-9]]=m['uuid']
def ref(i):return {'__id__':i}
def add(t,**kw):
 i=len(a);a.append(dict(__type__='cc.'+t,**kw));return ref(i)
def uid():return base64.b64encode(uuid.uuid5(uuid.NAMESPACE_URL,name+':'+str(len(a))).bytes).decode()[:22]
def vec(x=0,y=0,z=0):return dict(__type__='cc.Vec3',x=x,y=y,z=z)
def node(label,parent=None,x=0,y=0,w=720,h=1512,key=None):
 ch=[];cs=[]
 n=add('Node',_name=label,_parent=parent,_children=ch,_components=cs,_active=True,_layer=33554432,_lpos=vec(x,y),_lrot=dict(__type__='cc.Quat',x=0,y=0,z=0,w=1),_lscale=vec(1,1,1),_euler=vec(),_id='')
 if parent:a[parent['__id__']]['_children'].append(n)
 a[n['__id__']]['_prefab']=add('PrefabInfo',root=ref(1),asset=ref(0),fileId=uid(),instance=None,targetOverrides=None,nestedPrefabInstanceRoots=None)
 def comp(t,**kw):
  info=add('CompPrefabInfo',fileId=uid())
  cs.append(add(t,node=n,_enabled=True,__prefab=info,_id='',**kw))
 comp('UITransform',_contentSize=dict(__type__='cc.Size',width=w,height=h),_anchorPoint=dict(__type__='cc.Vec2',x=.5,y=.5))
 if key:comp('Sprite',_spriteFrame=dict(__uuid__=frames[key],__expectedType__='cc.SpriteFrame'),_sizeMode=0,_type=0,_isTrimmedMode=True,_color=dict(__type__='cc.Color',r=255,g=255,b=255,a=255))
 return n
for i in sorted(int(p.stem[5:]) for p in (root/'resources/03_Textures/FirstStage').glob('stage[0-9]*.json')):
 name=f'Level{i:02}'
 d=json.loads((root/f'resources/03_Textures/FirstStage/stage{i}.json').read_text())
 a=[];add('Prefab',_name=name,_native='',data=ref(1),optimizationPolicy=0,persistent=False)
 base=node(name);tiles=node('Board',base);gems=node('Diamonds',base);slots=node('Trays',base)
 W,H,N=[d[k] for k in ('width','height','colorboxnum')]
 u=60 if i==1 else min(574//W,675//H)
 for r,row in enumerate(d['grid']):
  for c,v in enumerate(row):
   if not v:continue
   x=(c-(W-1)/2)*u;y=756-(344 if i==1 else 567-H*u/2)-(r+.5)*u
   label=f'R{r+1:02}_C{c+1:02}'
   node(label,tiles,x,y,u+.3,u+.3,f'Tile_{v:02}')
   g=d['jewel'][r][c]
   if g:
    seated=i>1 and g==v
    s=u*(.79 if seated else .94 if i==1 else .95)
    node(label,gems,x,y,s,s,f'Block_{g:02}'+('_Collapsed' if seated else ''))
 for k in range(N):
  x=(k-(N-1)/2)*131
  node(f'Slot{k+1}',slots,x,-449,124,124,'slot_empty')
  node(f'Plate{k+1}',slots,x,-343,78,85,'plate_empty')
 start=(i-1)//10*10
 f=out/f'{start+1:03}-{start+10:03}'/(name+'.prefab')
 if f.exists() and '--regenerate' not in sys.argv:continue
 f.write_text(json.dumps(a,separators=(',',':')))
 print(name,len(a[tiles['__id__']]['_children']),len(a[gems['__id__']]['_children']),N)
for f in out.rglob('Level[0-9]*.prefab'):
 meta=f.with_suffix('.prefab.meta')
 if not meta.exists():
  info=json.loads((out/'011-020/Level20.prefab.meta').read_text())
  info['uuid']=str(uuid.uuid5(uuid.NAMESPACE_URL,'diamond-go/assets/LevelPreviews/'+f.name))
  info['userData']['syncNodeName']=f.stem
  meta.write_text(json.dumps(info,indent=2))
