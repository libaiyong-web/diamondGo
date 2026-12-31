//import { GameData } from "../data/GameData";

/**
 * super-html playable adapter
 * @help https://store.cocos.com/app/detail/3657
 * @home https://github.com/magician-f/cocos-playable-demo
 * @author https://github.com/magician-f
 */
export class super_html_playable {

    download() {
        //let channel = window["super_html_channel"];
        //console.log("super_html_playable.download, channel:", channel);
        //channel = "unity";

        // if(channel && channel.toUpperCase()=="UNITY")
        // {
        //     if(GameData.LANGUAGE_BUILD_TYPE == 2)
        //     {
        //         this.set_app_store_url("https://apps.apple.com/vn/app/id6756411412");
        //         this.set_google_play_url("https://play.google.com/store/apps/details?id=com.googleplay.ts.vn");
        //     }
        //     else
        //     {
        //         this.set_app_store_url("https://apps.apple.com/us/app/tiles-survive/id6738109752");
        //         this.set_google_play_url("https://play.google.com/store/apps/details?id=com.funplus.ts.global");
        //     }
        // }
        this.set_app_store_url("https://apps.apple.com/us/app/id6848446082");
        this.set_google_play_url("https://play.google.com/store/apps/details?id=com.nimblemind.diamond.go.color.sort");
        console.log("super_html_playable.download");
        //@ts-ignore
        window.super_html && super_html.download();
    }

    game_end() {
        console.log("super_html_playable.game end");
        //@ts-ignore
        window.super_html && super_html.game_end();
    }

    /**
     * 是否隐藏下载按钮，意味着使用平台注入的下载按钮
     * channel : google
     */
    is_hide_download() {
        //@ts-ignore
        if (window.super_html && super_html.is_hide_download) {
            //@ts-ignore
            return super_html.is_hide_download();
        }
        return false
    }

    /**
     * 设置商店地址
     * channel : unity
     * @param url https://play.google.com/store/apps/details?id=com.unity3d.auicreativetestapp
     */
    set_google_play_url(url: string) {
        //@ts-ignore
        window.super_html && (super_html.google_play_url = url);
    }

    /**
    * 设置商店地址
    * channel : unity
    * @param url https://apps.apple.com/us/app/ad-testing/id1463016906
    */
    set_app_store_url(url: string) {
        //@ts-ignore
        window.super_html && (super_html.appstore_url = url);
    }


}
export default new super_html_playable();