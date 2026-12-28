import { _decorator, Component, Node } from 'cc';
import { PlayableSDK } from '../Tools/PlayableSDK';

const { ccclass, property } = _decorator;

@ccclass('UIManager')
export class UIManager extends Component {

    @property({ type: Node, displayName: '效果节点', tooltip: '2D 特效挂点容器', group: { id: '1', name: '引用' } })
    public effectNode: Node | null = null;

    /** 下载按钮点击，跳转应用商店（编辑器 Button Click Events 绑定此方法） */
    public onDownloadClick(): void {
        PlayableSDK.download('EndPage');
    }
}
