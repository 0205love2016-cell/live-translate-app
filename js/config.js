/**
 * @file config.js
 * @description 即時翻譯 APP 全域設定與 Logger 模組
 * 所有常數集中管理，使用 Object.freeze 確保不可變性
 */

/**
 * 全域設定物件
 * @readonly
 * @enum {Object}
 */
const CONFIG = Object.freeze({
    /** Gemini API 金鑰，部署前務必替換為實際金鑰 */
    API_KEY: 'AQ.Ab8RN6IS9UMscPKxhPXuSPdD9vHEHBY4RIp1OjuDqwqej9Jbgg',

    /** WebSocket 端點 URL */
    WS_ENDPOINT: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',

    /** 使用的模型 ID */
    MODEL_ID: 'models/gemini-3.5-live-translate-preview',

    /** 音訊相關設定 */
    AUDIO: Object.freeze({
        /** 麥克風輸入取樣率（Hz） */
        INPUT_SAMPLE_RATE: 16000,
        /** 播放輸出取樣率（Hz） */
        OUTPUT_SAMPLE_RATE: 24000,
        /** 聲道數 */
        CHANNELS: 1,
        /** 位元深度 */
        BIT_DEPTH: 16,
    }),

    /** 預設語言設定 */
    DEFAULTS: Object.freeze({
        /** 使用者自身語言代碼 */
        SELF_LANG: 'zh-TW',
        /** 對方語言代碼 */
        PARTNER_LANG: 'ja',
    }),

    /** UI 相關設定 */
    UI: Object.freeze({
        /** 對話紀錄最大顯示行數 */
        MAX_TRANSCRIPT_LINES: 50,
        /** 捲動防抖延遲（毫秒） */
        SCROLL_DEBOUNCE_MS: 100,
    }),
});

/**
 * 自訂日誌工具
 * 統一封裝 console 方法，禁止直接使用 console.log
 * @readonly
 */
const Logger = Object.freeze({
    /**
     * 輸出一般資訊日誌
     * @param {...*} args - 要輸出的內容
     */
    info: (...args) => {
        console.info('[INFO]', ...args);
    },

    /**
     * 輸出警告日誌
     * @param {...*} args - 要輸出的內容
     */
    warn: (...args) => {
        console.warn('[WARN]', ...args);
    },

    /**
     * 輸出錯誤日誌
     * @param {...*} args - 要輸出的內容
     */
    error: (...args) => {
        console.error('[ERROR]', ...args);
    },
});
