import { _decorator, CCString } from 'cc';
const { ccclass, property } = _decorator;

export function locale(tag: string) {
    const parts = tag.toUpperCase().replace(/-/g,'_').split('_');
    if (parts[0] !== 'ZH') return parts[0];
    if (parts.indexOf('HANS') !== -1) return 'ZH_CN';
    return parts.some(v => ['HANT', 'TW', 'HK', 'MO'].indexOf(v) !== -1) ? 'ZH_TW' : 'ZH_CN';
}

const language = locale(new window.URLSearchParams(location.search).get('lang') || navigator.language || 'en');

export function levelTitle(id:number):string {
    const titles:Record<string,string> = {
        ZH_CN:'第#关',ZH_TW:'第#關',JA:'レベル#',KO:'레벨 #',VI:'Cấp #',AR:'المستوى #',
        DE:'Level #',FR:'Niveau #',ES:'Nivel #',IT:'Livello #',PL:'Poziom #',
        NL:'Level #',TR:'Seviye #',PT:'Nível #',RU:'Уровень #'
    };
    return (titles[language] || 'Level #').replace('#',String(id));
}

export function difficultyTitle(extreme:boolean){
    const names:Record<string,string[]>={
        ZH_CN:['困难','极难'],ZH_TW:['困難','極難'],EN:['Hard','Extreme'],
        JA:['難しい','超難関'],KO:['어려움','매우 어려움'],VI:['Khó','Cực khó'],
        AR:['صعب','صعب جدًا'],DE:['Schwer','Extrem schwer'],FR:['Difficile','Très difficile'],
        ES:['Difícil','Extremo'],IT:['Difficile','Estremo'],PL:['Trudny','Bardzo trudny'],
        NL:['Moeilijk','Extreem moeilijk'],TR:['Zor','Çok zor'],PT:['Difícil','Extremo'],RU:['Сложно','Очень сложно']
    };
    return (names[language]||names.EN)[extreme?1:0];
}

@ccclass('DiamondText')
export class DiamondText {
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

    read(code = language): string {
        return (this as any)[code + '_str']?.trim() || this.EN_str;
    }
}

export const play = () => Object.assign(new DiamondText(), {
    "VI_str": "Chơi ngay",
    "AR_str": "العب الآن",
    "DE_str": "Jetzt spielen",
    "EN_str": "PLAY NOW",
    "ES_str": "Jugar ahora",
    "FR_str": "Jouer maintenant",
    "JA_str": "今すぐプレイ",
    "KO_str": "지금 플레이",
    "PL_str": "Graj teraz",
    "NL_str": "Nu spelen",
    "TR_str": "Şimdi oyna",
    "PT_str": "Jogar agora",
    "RU_str": "Играть сейчас",
    "ZH_TW_str": "立刻遊玩",
    "ZH_CN_str": "立即游玩"
});
export const install = () => Object.assign(new DiamondText(), {
    "VI_str": "Cài miễn phí",
    "AR_str": "ثبّت مجانًا",
    "DE_str": "Gratis installieren",
    "EN_str": "INSTALL FREE",
    "ES_str": "Instalar gratis",
    "FR_str": "Installer gratuitement",
    "JA_str": "無料インストール",
    "KO_str": "무료 설치",
    "PL_str": "Zainstaluj za darmo",
    "NL_str": "Gratis installeren",
    "TR_str": "Ücretsiz yükle",
    "PT_str": "Instalar grátis",
    "RU_str": "Установить бесплатно",
    "ZH_TW_str": "免費安裝",
    "ZH_CN_str": "免费安装"
});
export const reveal = () => Object.assign(new DiamondText(), {
    "VI_str": "Chạm vào đá để mở ô.",
    "AR_str": "اضغط على الجواهر لكشف الخانات.",
    "DE_str": "Tippe auf Steine, um Felder aufzudecken.",
    "EN_str": "Tap gems to reveal slots.",
    "ES_str": "Toca gemas para revelar casillas.",
    "FR_str": "Touche les gemmes pour voir les cases.",
    "JA_str": "宝石をタップしてマスを出そう。",
    "KO_str": "보석을 눌러 칸을 드러내세요.",
    "PL_str": "Dotknij klejnotów, by odkryć pola.",
    "NL_str": "Tik op edelstenen om vakjes te zien.",
    "TR_str": "Taşlara dokunarak yuvaları aç.",
    "PT_str": "Toque nas gemas para revelar espaços.",
    "RU_str": "Нажмите на камни, чтобы открыть ячейки.",
    "ZH_TW_str": "點擊寶石，露出下方的空格。",
    "ZH_CN_str": "点击宝石，露出下方的空格。"
});
export const more = () => Object.assign(new DiamondText(), {
    "VI_str": "Chạm thêm đá để mở ô.",
    "AR_str": "اضغط على المزيد من الجواهر.",
    "DE_str": "Tippe auf weitere Steine.",
    "EN_str": "Tap more gems to reveal slots.",
    "ES_str": "Toca más gemas para ver más casillas.",
    "FR_str": "Touche d’autres gemmes.",
    "JA_str": "ほかの宝石もタップしよう。",
    "KO_str": "다른 보석도 눌러 보세요.",
    "PL_str": "Dotknij kolejnych klejnotów.",
    "NL_str": "Tik op meer edelstenen.",
    "TR_str": "Daha fazla taşa dokun.",
    "PT_str": "Toque em mais gemas.",
    "RU_str": "Нажмите на другие камни.",
    "ZH_TW_str": "點擊其他寶石，露出更多空格。",
    "ZH_CN_str": "点击其他宝石，露出更多空格。"
});
export const match = () => Object.assign(new DiamondText(), {
    "VI_str": "Đá lấp ô cùng màu.",
    "AR_str": "تملأ الجواهر الخانات من لونها.",
    "DE_str": "Steine füllen gleichfarbige Felder.",
    "EN_str": "Gems fill matching slots.",
    "ES_str": "Cada gema va en una casilla de su color.",
    "FR_str": "Chaque gemme va sur sa couleur.",
    "JA_str": "宝石は同じ色のマスに入るよ。",
    "KO_str": "보석은 같은 색 칸을 채워요.",
    "PL_str": "Klejnoty trafiają na pola tego koloru.",
    "NL_str": "Elke steen vult een vakje van zijn kleur.",
    "TR_str": "Taşlar aynı renkteki yuvaları doldurur.",
    "PT_str": "As gemas preenchem espaços da mesma cor.",
    "RU_str": "Камни заполняют ячейки своего цвета.",
    "ZH_TW_str": "寶石會填入相同顏色的空格。",
    "ZH_CN_str": "宝石会填入相同颜色的空格。"
});
export const confirm = () => Object.assign(new DiamondText(), {
    "VI_str": "Đã hiểu",
    "AR_str": "فهمت",
    "DE_str": "Verstanden",
    "EN_str": "GOT IT",
    "ES_str": "Entendido",
    "FR_str": "Compris",
    "JA_str": "わかった",
    "KO_str": "확인",
    "PL_str": "Rozumiem",
    "NL_str": "Begrepen",
    "TR_str": "Anladım",
    "PT_str": "Entendi",
    "RU_str": "Понятно",
    "ZH_TW_str": "知道了",
    "ZH_CN_str": "知道了"
});
export const full = () => Object.assign(new DiamondText(), {
    "VI_str": "Khay đầy!",
    "AR_str": "الدرج ممتلئ!",
    "DE_str": "Ablage voll!",
    "EN_str": "Tray Full!",
    "ES_str": "¡Bandeja llena!",
    "FR_str": "Plateau plein !",
    "JA_str": "トレイがいっぱい！",
    "KO_str": "트레이가 가득 찼어요!",
    "PL_str": "Pełna tacka!",
    "NL_str": "Bakje vol!",
    "TR_str": "Tepsi dolu!",
    "PT_str": "Bandeja cheia!",
    "RU_str": "Лоток полон!",
    "ZH_TW_str": "托盤已滿！",
    "ZH_CN_str": "托盘已满！"
});
export const retry = () => Object.assign(new DiamondText(), {
    "VI_str": "Thử lại",
    "AR_str": "حاول مجددًا",
    "DE_str": "Nochmal",
    "EN_str": "RETRY",
    "ES_str": "Reintentar",
    "FR_str": "Réessayer",
    "JA_str": "再挑戦",
    "KO_str": "재도전",
    "PL_str": "Spróbuj znów",
    "NL_str": "Opnieuw",
    "TR_str": "Tekrar dene",
    "PT_str": "Tentar de novo",
    "RU_str": "Повторить",
    "ZH_TW_str": "重試本關",
    "ZH_CN_str": "重试本关"
});
export const complete = () => Object.assign(new DiamondText(), {
    "VI_str": "Mở khóa thêm nhiều mẫu đẹp",
    "AR_str": "افتح المزيد من التصاميم الرائعة",
    "DE_str": "Entdecke mehr schöne Motive",
    "EN_str": "Unlock more beautiful designs",
    "ES_str": "Desbloquea más diseños increíbles",
    "FR_str": "Débloque de superbes motifs",
    "JA_str": "もっと素敵な絵柄を解放しよう",
    "KO_str": "더 많은 멋진 도안을 잠금 해제하세요",
    "PL_str": "Odblokuj więcej pięknych wzorów",
    "NL_str": "Ontgrendel meer mooie patronen",
    "TR_str": "Daha fazla güzel desen aç",
    "PT_str": "Desbloqueie mais lindos desenhos",
    "RU_str": "Откройте больше красивых узоров",
    "ZH_TW_str": "解鎖更多精美圖案",
    "ZH_CN_str": "解锁更多精美图案"
});
export const all = complete;
