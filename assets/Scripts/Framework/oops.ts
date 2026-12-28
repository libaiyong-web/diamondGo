/**
 * 渠道接口与商店地址（对接 playable 工具箱打出的渠道包）。
 * 工具箱打包时按下面两个静态字段的写法读取地址，改地址只改这里再重新打包；
 * 字段格式 `static xxxUrl: string = "..."` 不要改写成别的形式。
 */
export class oops {
    static appstoreUrl: string = "";
    static googleUrl: string = "";

    /** 渠道包注入的接口对象；预览环境下不存在，返回 null */
    private static get _html(): any {
        return (window as any).super_html || null;
    }

    /** 当前是否处于 super_html 渠道包环境 */
    static hasSuperHtml(): boolean {
        return !!oops._html;
    }

    /** 当前是否 Google 渠道（含横竖屏变体）。Google 自带下载入口，需隐藏游戏内常驻下载按钮 */
    static isGoogleChannel(): boolean {
        const html = oops._html;
        if (!html) return false;
        return String(html.channel || '').toLowerCase().indexOf('google') === 0;
    }

    /** 通知渠道游戏结束并跳转商店 */
    static jumpToStore(): void {
        const html = oops._html;
        if (!html) return;
        html.game_end && html.game_end();
        html.download && html.download();
    }
}
