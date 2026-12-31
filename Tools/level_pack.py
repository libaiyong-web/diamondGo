"""Stage only the selected Diamond Go resources and generic runtime."""
import json, os, re, shutil, subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT/'Tools'

def read(path):
    return json.loads(path.read_text())

def scene_level():
    ids = [x['levelId'] for x in read(ROOT/'assets/scene.scene') if 'levelId' in x]
    if len(ids)!=1 or type(ids[0]) is not int or not 1<=ids[0]<=100:
        raise ValueError('请在 Creator 保存唯一的当前关卡编号，或显式使用 --levels 1')
    return ids[0]

def patch(file, changes):
    s=file.read_text()
    for old,new in changes:
        if s.count(old)!=1:
            raise ValueError(f'{file.name}: anchor changed: {old}')
        s=s.replace(old,new)
    file.write_text(s)

def stage(dst,n):
    for name in ['settings','assets']:
        shutil.copytree(ROOT/name,dst/name,ignore=shutil.ignore_patterns('LevelPreviews','LevelPreviews.meta','.DS_Store','._*'))
    for name in ['package.json','tsconfig.json']:
        shutil.copy2(ROOT/name,dst/name)
    subprocess.run(['node',TOOLS/'DiamondLean.cjs',dst],check=True)
    tex=dst/'assets/resources/03_Textures'
    stagefile=tex/f'FirstStage/stage{n}.json'
    data=read(stagefile)
    for f in stagefile.parent.glob('stage*.json'):
        if f!=stagefile:
            f.unlink()
            Path(str(f)+'.meta').unlink()
    colors={'09','16'}
    for key in ['grid','jewel']:
        for row in data.get(key,[]):
            colors.update(f'{x:02}' for x in row if x>0)
    for folder in ['Trays','Tiles','Placed','Gems']:
        for f in (tex/folder).glob('*.png'):
            if folder=='Gems' and f.stem=='Block_29': continue
            m=re.fullmatch(r'(?:Tile_|Block_|plate_)?(\d+)(?:_Collapsed)?',f.stem)
            if m and m[1] not in colors:
                f.unlink()
                Path(str(f)+'.meta').unlink()
    src=dst/'assets/Scripts'
    game=src/'Game'
    cfg=game/'Config/PlayableGameConfig.ts'
    s,k=re.subn(r'extraColors:\[[^\]]*\]', 'extraColors:'+json.dumps(sorted(colors-{'09','16'})),cfg.read_text())
    if k!=1: raise ValueError('extraColors')
    cfg.write_text(s)
    subprocess.run(['node',TOOLS/'atlas-trim.cjs',tex/'SpinePages/anim_fx_cannon.png',
                    dst/'assets/resources/Spine43/cannon.txt',*sorted(colors)],check=True)
    obstacle=[]
    if data.get('item02'): obstacle.extend(['GlassCover_Frost_261218','GlassCover_Label_261218','img_bolizhao_kuang'])
    if data.get('item03'): obstacle.append('RoundedIceTexture')
    if data.get('item04'): obstacle.append('com_img_grass_block')
    for f in (tex/'Obstacles').glob('*.png'):
        if f.stem not in obstacle:
            f.unlink()
            Path(str(f)+'.meta').unlink()
    rnd=game/'Manager/DiamondRound.ts'
    content,k=re.subn(r'Obstacles:\[[^\]]*\]', 'Obstacles:'+json.dumps(obstacle),rnd.read_text())
    if k!=1: raise ValueError('Obstacles')
    rnd.write_text(content)
    routes=game/'Manager/ColorStage.ts'
    def selected(m):
        route=json.loads(m[1])
        return 'const route:Record<number,number[]>='+json.dumps({str(n):route[str(n)]} if str(n) in route else {})+';'
    content,k=re.subn(r'const route:Record<number,number\[\]>=(.*);',selected,routes.read_text())
    if k!=1: raise ValueError('guide routes')
    routes.write_text(content)
    # The runtime now owns the generic SDK. Freeze the exported order in this copy only.
    patch(rnd,[("const fixed = (window as any).__playableLoadingManaged ? (window as any).CustomGameData?.levelId : undefined;",f"const fixed = {n};")])
    cfg=read(TOOLS/'DiamondBuild.json')
    cfg['useSplashScreen']=False
    (dst/'trial.json').write_text(json.dumps(cfg))
    return sorted(colors)

def creator():
    return os.environ.get('COCOS_CREATOR','/Applications/Cocos/Creator/3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator')

def prepare_images(dst,cache):
    if read(TOOLS/'image-compression.json')['enabled']:
        subprocess.run([creator(),TOOLS/'prepare-webp.cjs',dst,cache],
                       env={**os.environ,'ELECTRON_RUN_AS_NODE':'1'},check=True)

def build(dst,log):
    prepare_images(dst,ROOT/'build/.记录/generic/webp-cache')
    with log.open('w') as stream:
        code=subprocess.run([creator(),'--project',dst,'--build',f'configPath={dst}/trial.json'],stdout=stream,stderr=subprocess.STDOUT).returncode
    web=dst/'build/web-mobile'
    if code not in (0,36) or not (web/'src/settings.json').is_file():
        raise RuntimeError(f'Creator {code}: {log}')
    return web
