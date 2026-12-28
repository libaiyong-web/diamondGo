import { _decorator, Component, Node } from 'cc';
const { ccclass, property } = _decorator;

@ccclass('TestScene')
export class TestScene extends Component {
    start() {
        console.log("Testscene...start");
    }

    update(deltaTime: number) {
        
    }
}

