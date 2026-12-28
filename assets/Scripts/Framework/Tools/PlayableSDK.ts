import { oops } from "../oops";

declare var window: any;

export enum PlatForm {
	Aarki = "Aarki",
	Applovin = "Applovin",
	Facebook = "Facebook",
	Google = "Google",
	IronSource = "IronSource",
	Liftoff = "Liftoff",
	Mintegral = "Mintegral",
	Moloco = "Moloco",
	Tiktok = "Tiktok",
	Unity = "Unity",
	Vungle = "Vungle",
	Wechat = "Wechat",
	Preview = "Preview",
}

export type TAnalyticsConfig = {
	playableId: string; //素材唯一 ID
	playableVersion: string; //素材版本号
	distributorName: string; //发行/项目方名称
};

/**
 * 统一多平台试玩广告 SDK 入口。
 * 同时兼容 myc_playable / playableAnalytics / super_html(oops) / Facebook / Wechat。
 * 新项目配置商店地址时，优先在 oops.ts 中填写 googleUrl / appstoreUrl（供 playable 工具箱打包读取）。
 */
export class PlayableSDK {
	private static isFirstDisplay = false;

	/** 兜底商店地址（优先使用 oops.ts 中的地址，留空即可） */
	static androidUrl = "";
	static iosUrl = "";

	/**
	 * 渠道/平台
	 */
	static get platform(): PlatForm {
		if ("__PLATFORM" in window) {
			if (window.__PLATFORM) return PlatForm[window.__PLATFORM];
		}

		// super_html Google 渠道
		if (oops.isGoogleChannel()) {
			return PlatForm.Google;
		}

		// Facebook 测试平台注入 FbPlayableAd 对象，不依赖 __PLATFORM
		if (window.FbPlayableAd) {
			return PlatForm.Facebook;
		}

		if (window.wx) {
			return PlatForm.Wechat;
		}

		return PlatForm.Preview;
	}

	static isGoogle(): boolean {
		return PlayableSDK.platform === PlatForm.Google || oops.isGoogleChannel();
	}

	/**
	 * 追踪试玩进度（0 ~ 100）
	 * AppLovin 渠道：会触发 CHALLENGE_STARTED/CHALLENGE_PASS_25/50/75/CHALLENGE_SOLVED/CHALLENGE_FAILED
	 */
	static sendGameProgress(progress: number): void {
		const clamped = Math.max(0, Math.min(100, Math.round(progress)));
		if (PlayableSDK.platform === PlatForm.Applovin || PlayableSDK.platform === PlatForm.Unity) {
			window.playableAnalytics?.trackCustomEvent("challenge_progress", { progress: clamped });
		}
	}

	static setStoreUrl(storeUrl: { ios: string; android: string }): void {
		if (window.myc_playable) {
			window.myc_playable.setStore(storeUrl);
		}
	}

	/**
	 * 隐藏加载进度并上报首屏曝光
	 */
	static hideLoadingBar(): void {
		if (!PlayableSDK.isFirstDisplay) {
			PlayableSDK.isFirstDisplay = true;
			window.playableAnalytics?.onDisplay();
		}
		if (window.setLoadingProgress) {
			window.setLoadingProgress(100);
		}
		// Facebook 要求广告加载完成时立即调用 onCTAClick() 完成激活
		if (PlayableSDK.platform === PlatForm.Facebook) {
			if (window.FbPlayableAd && window.FbPlayableAd.onCTAClick) {
				window.FbPlayableAd.onCTAClick();
			}
		}
	}

	/**
	 * 跳转下载
	 * @param from 结束页面一定要传入 'EndPage'，否则不会额外触发 onCompleted 统计事件
	 */
	static download(from?: string): void {
		if (window.playableAnalytics) {
			window.playableAnalytics.onInstall("None");
			if (from === "EndPage") {
				window.playableAnalytics.onCompleted();
			}
		}
		if (window.myc_playable) {
			window.myc_playable.download();
		} else if (oops.hasSuperHtml()) {
			oops.jumpToStore();
		} else if (PlayableSDK.platform === PlatForm.Facebook) {
			if (window.FbPlayableAd && window.FbPlayableAd.onCTAClick) {
				window.FbPlayableAd.onCTAClick();
			}
		} else if (PlayableSDK.platform === PlatForm.Wechat) {
			window.wx.notifyMiniProgramPlayableStatus({
				isEnd: true,
			});
		} else {
			// 兜底：优先取 oops.ts 配置，再取 PlayableSDK 兜底链接
			const url = oops.googleUrl || oops.appstoreUrl || PlayableSDK.androidUrl || PlayableSDK.iosUrl;
			if (url) {
				window.open(url, '_blank');
			}
		}
	}

	/** 上报重玩 */
	static reportGameRetry(): void {
		if (window.playableAnalytics) {
			window.playableAnalytics.onRetry();
		}
	}

	/** 上报结束页展示 */
	static reportGameEnd(): void {
		if (window.playableAnalytics) {
			window.playableAnalytics.onShowEndCard();
		}
	}
}
