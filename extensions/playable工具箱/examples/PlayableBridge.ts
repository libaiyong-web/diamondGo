// 可复制到任何 Cocos Creator 3.8 项目的 assets/Scripts。编辑器预览无 SDK 时安全跳过。
interface Runtime {
    readonly channel: string;
    readonly persistentCta: boolean;
    readonly audible: boolean;
    readonly readyState: boolean;
    retry(): void;
    ready(): void;
    progress(percent: number): void;
    end(outcome: 'win' | 'lose' | 'neutral'): void;
    download(): void;
}
function runtime(): Runtime | undefined {
    return (globalThis as typeof globalThis & { PlayableToolbox?: Runtime }).PlayableToolbox;
}
export const PlayableBridge = {
    get channel() { return runtime()?.channel ?? 'preview'; },
    get persistentCta() { return runtime()?.persistentCta ?? false; },
    get audible() { return runtime()?.audible ?? true; },
    retry() { runtime()?.retry(); },
    ready() { runtime()?.ready(); },
    progress(percent: number) { runtime()?.progress(percent); },
    end(outcome: 'win' | 'lose' | 'neutral' = 'neutral') { runtime()?.end(outcome); },
    download() { runtime()?.download(); }
};
