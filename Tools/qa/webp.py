"""Exercise image preparation without running a Creator build or replacing exports."""
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import level_pack as lp


def check(level, cache):
    with tempfile.TemporaryDirectory(prefix='.DiamondGoPack.') as tmp:
        dst = Path(tmp)
        lp.stage(dst, level)
        lp.prepare_images(dst, cache)
        report = lp.read(dst/'image-optimization.json')
        assert report['images'] and report['bytes'] < report['sourceBytes']
        for image in report['images']:
            source, output = image['source'], image['output']
            before = lp.read(lp.ROOT/(source+'.meta'))
            after = lp.read(dst/(output+'.meta'))
            before['files'] = after['files']
            assert before == after and Path(output).suffix in after['files'], source
            assert image['alphaUnchanged'] and (dst/output).stat().st_size == image['bytes']
            if output != source:
                assert not (dst/source).exists() and not (dst/(source+'.meta')).exists()
        pages = dst/'assets/resources/03_Textures/SpinePages'
        for atlas in (dst/'assets/resources/Spine43').rglob('*.txt'):
            if atlas.name.endswith('_data.txt'):
                continue
            page = atlas.read_text().splitlines()[0]
            assert (atlas.parent/page).is_file() or (pages/page).is_file(), atlas
        return report


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as cache:
        first = check(5, cache)
        check(100, cache)
        repeat = check(5, cache)
        assert all(i['cacheHit'] for i in repeat['images'])
        assert [i['sha256'] for i in first['images']] == [i['sha256'] for i in repeat['images']]
