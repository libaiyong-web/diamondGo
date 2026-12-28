#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
r="${DIAMOND_CACHE:-$PWD/build/.记录/DiamondPack}"
mkdir -p "$r"
d=$(mktemp -d "$PWD/../.DiamondGoPack.XXXXXX")
echo "$d" > "$r/workdir"
cp -R settings playable.config.json package.json tsconfig.json "$d/"
rsync -a --exclude=/LevelPreviews --exclude=/LevelPreviews.meta assets/ "$d/assets/"
node Tools/DiamondLean.cjs "$d"
sed 's/"useSplashScreen": true/"useSplashScreen": false/' Tools/DiamondBuild.json > "$d/trial.json"
code=0
/Applications/Cocos/Creator/3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator --project "$d" --build "configPath=$d/trial.json" > "$r/creator.log" 2>&1 || code=$?
echo "Creator: $code"
[ "$code" = 36 ] || [ "$code" = 0 ] || exit "$code"
node Tools/DiamondBase.cjs > "$r/pack.log"
node Tools/TrialSplash.cjs "$r/raw.html" "$r/candidate.html"
mv "$r/candidate.html" "$r/base.html"
