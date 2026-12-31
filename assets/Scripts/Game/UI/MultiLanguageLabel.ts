import { _decorator, Component, Label, CCString } from 'cc';
import { locale } from './DiamondText';
const { ccclass, property } = _decorator;
@ccclass('MultiLanguageLabel')
export class MultiLanguageLabel extends Component {
    @property({ type: CCString, displayName: "越南语"})
    VI_str: string = "";
    @property({ type: CCString, displayName: "阿拉伯语"})
    AR_str: string = "";
    @property({ type: CCString, displayName: "德语" })
    DE_str: string = "";
    @property({ type: CCString, displayName: "英语" })
    EN_str: string = "";
    @property({ type: CCString, displayName: "西班牙语" })
    ES_str: string = "";
    @property({ type: CCString, displayName: "法语" })
    FR_str: string = "";
    @property({ type: CCString, displayName: "日语" })
    JA_str: string = "";
    @property({ type: CCString, displayName: "韩语" })
    KO_str: string = "";
    @property({ type: CCString, displayName: "波兰语" })
    PL_str: string = "";
    @property({ type: CCString, displayName: "荷兰语" })
    NL_str: string = "";
    @property({ type: CCString, displayName: "土耳其语" })
    TR_str: string = "";
    @property({ type: CCString, displayName: "葡萄牙语" })
    PT_str: string = "";
    @property({ type: CCString, displayName: "俄语" })
    RU_str: string = "";
    @property({ type: CCString, displayName: "繁体中文" })
    ZH_TW_str: string = "";
    @property({ type: CCString, displayName: "简体中文" })
    ZH_CN_str: string = "";

    start() {
        this.switchLanguage(new window.URLSearchParams(location.search).get('lang') || navigator.language);
    }
    switchLanguage(tag: string) {
        const label = this.getComponent(Label);
        const value = (this as any)[locale(tag) + '_str']?.trim() || this.EN_str;
        if (label && value) label.string = value;
    }
}
