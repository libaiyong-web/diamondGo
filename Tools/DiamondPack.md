# 大炮拼豆 · 网站接入
- Cocos 3.8.8 预览或 build/.记录/DiamondPack/base.html 加 ?stage=5 单关试玩；?levels=5,2,1,4 顺序预览。不传参数为前 100 关。
- 修改源码、素材、关卡后在工程根目录执行 bash Tools/DiamondBuild.sh 更新网站底包；普通选关无需再构建。
- node Tools/DiamondPack.cjs 5,2,1,4 build/Trial/DiamondGo-5214.html
- 只接受 1～4 个互不重复的 1～100 整数 ID，逗号分隔。输出单文件 HTML，固定顺序，不受网址参数影响。共用底包包含全部资源，不按选关裁剪。此命令只生成预览；投放使用 DiamondChannels.cjs，商店地址见 playable.config.json。

## 刷新本机 100 份单关预览

先确认底包构建成功，再在项目根目录执行：

```bash
for n in {1..100}; do
  node Tools/DiamondPack.cjs "$n" "build/单关试玩/DiamondGo-Level$(printf '%02d' "$n").html" || break
done
```

网站单关预览从工程底包读取，固定选关导出另插入关卡顺序。保留 build/.记录/DiamondPack/workdir 指向的构建副本，渠道脚本会用到它。迁移机器或清理副本后需重建。不要把调试日志放进成品目录。
