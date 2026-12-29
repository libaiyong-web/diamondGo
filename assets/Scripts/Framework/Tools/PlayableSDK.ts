/** 通用 HTML 仅向宿主传递真实事件；编辑器预览不跳商店。 */
export class PlayableSDK {
    private static last = -Infinity;
    private static sent = new Set<string>();
    static event(name: string, once = true): void {
        if (once && this.sent.has(name)) return;
        this.sent.add(name);
        (window as any).diamondGoEvent?.(name);
    }
    static hideLoadingBar(): void {
        if ((window as any).__playableLoadingManaged) window.dispatchEvent(new Event('diamondgo-playable-loaded'));
    }
    static sendGameProgress(value: number): void {
        for (const p of [25,50,75]) if (value >= p) this.event('CHALLENGE_PASS_' + p);
    }
    static download(_from?: string): void {
        const w = window as any;
        const now = performance.now();
        if (document.hidden || now - this.last < 800 || !w.diamondGoCanClick?.()) return;
        this.last = now;
        this.event('CTA_CLICKED', false);
        w.gameDownload?.();
    }
    static reportGameRetry(): void {
        this.event('CHALLENGE_RETRY', false);
    }
    static reportGameEnd(win: boolean | null): void {
        if (win !== null) this.event(win ? 'CHALLENGE_SOLVED' : 'CHALLENGE_FAILED');
        this.event('ENDCARD_SHOWN');
    }
}
