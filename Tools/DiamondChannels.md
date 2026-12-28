# 四渠道导出
在项目根目录执行 node Tools/DiamondChannels.cjs 5 build/四渠道测试/Level05 all
末项支持 all、unity、applovin、google、mintegral。Google 是单 index.html ZIP，其余为 HTML。网站可传逗号分隔的 1–4 个不同关卡。
商店配置由 playable.config.json 优先提供，Android 使用 Diamond Go 正式地址，iOS 暂用同一个 Google Play 地址。更换双端链接后重新执行导出。玩法或资源变化后先执行 bash Tools/DiamondBuild.sh。
