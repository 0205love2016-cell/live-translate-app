/**
 * @file websocket.js
 * @description Gemini Live API WebSocket 連線管理模組
 * 負責建立、維護 WebSocket 連線，處理雙向音訊串流與轉錄訊息
 * 依賴：config.js（CONFIG, Logger）
 */

/** 連線超時時間（毫秒） */
const WS_CONNECT_TIMEOUT_MS = 15000;

/**
 * Gemini Live 雙向串流工作階段
 * 管理與 Gemini API 的 WebSocket 連線，處理音訊傳送與接收
 *
 * @class GeminiLiveSession
 */
class GeminiLiveSession {
    /**
     * 建立 Gemini Live 工作階段
     *
     * @param {string} targetLang - 翻譯目標語言代碼（例如 'ja'、'en'）
     * @param {Object} callbacks - 事件回呼函數集合
     * @param {Function} callbacks.onAudio - 接收音訊資料回呼，參數為 Base64 字串
     * @param {Function} callbacks.onInputTranscript - 輸入語音轉錄回呼，參數為文字字串
     * @param {Function} callbacks.onOutputTranscript - 輸出翻譯轉錄回呼，參數為文字字串
     * @param {Function} callbacks.onStateChange - 連線狀態變更回呼，參數為狀態字串
     * @param {Function} callbacks.onError - 錯誤回呼，參數為 Error 物件
     */
    constructor(targetLang, callbacks) {
        /** @type {WebSocket|null} WebSocket 實例 */
        this.ws = null;

        /** @type {string} 翻譯目標語言代碼 */
        this.targetLang = targetLang;

        /** @type {Object} 事件回呼函數集合 */
        this.callbacks = callbacks;

        /**
         * 連線狀態
         * @type {'disconnected'|'connecting'|'connected'|'error'}
         */
        this.state = 'disconnected';

        /** @type {number|null} 連線超時計時器 */
        this._connectTimer = null;
    }

    /**
     * 建立 WebSocket 連線
     * 回傳 Promise，在 setupComplete 收到時 resolve，錯誤時 reject
     *
     * @returns {Promise<void>} 連線建立完成的 Promise
     * @throws {Error} 當 WebSocket 建立失敗或超時時拋出錯誤
     */
    connect() {
        return new Promise((resolve, reject) => {
            /** 防止 onerror + onclose 重複觸發 reject */
            let settled = false;

            /**
             * 安全的 reject 包裝，確保只執行一次
             * @param {Error} err - 錯誤物件
             */
            const safeReject = (err) => {
                if (settled) return;
                settled = true;
                reject(err);
            };

            /**
             * 安全的 resolve 包裝，確保只執行一次
             */
            const safeResolve = () => {
                if (settled) return;
                settled = true;
                resolve();
            };

            try {
                const url = `${CONFIG.WS_ENDPOINT}?key=${CONFIG.API_KEY}`;

                this._updateState('connecting');
                Logger.info('正在建立 WebSocket 連線...', url.replace(CONFIG.API_KEY, '***'));

                this.ws = new WebSocket(url);

                /** 連線超時處理 */
                this._connectTimer = setTimeout(() => {
                    Logger.error(`WebSocket 連線超時（${WS_CONNECT_TIMEOUT_MS}ms）`);
                    this._updateState('error');
                    if (this.ws) {
                        this.ws.close();
                    }
                    safeReject(new Error(`連線超時（${WS_CONNECT_TIMEOUT_MS / 1000} 秒）`));
                }, WS_CONNECT_TIMEOUT_MS);

                /**
                 * 連線開啟事件
                 * 連線建立後立即發送 setup 訊息
                 */
                this.ws.onopen = () => {
                    Logger.info('WebSocket 連線已開啟，正在發送 setup 訊息');
                    this._sendSetup();
                };

                /**
                 * 訊息接收事件
                 * 委派至 _handleMessage 解析，setupComplete 時 resolve
                 */
                this.ws.onmessage = async (event) => {
                    await this._handleMessage(event, safeResolve);
                };

                /**
                 * 連線錯誤事件
                 */
                this.ws.onerror = (event) => {
                    Logger.error('WebSocket 連線錯誤：', event);
                    this._clearConnectTimer();
                    this._updateState('error');

                    const err = new Error('WebSocket 連線發生錯誤');
                    if (this.callbacks.onError) {
                        this.callbacks.onError(err);
                    }
                    safeReject(err);
                };

                /**
                 * 連線關閉事件
                 * 若仍在 connecting 狀態，視為連線失敗
                 */
                this.ws.onclose = (event) => {
                    this._clearConnectTimer();
                    const reason = event.reason || '未知原因';
                    Logger.info(`WebSocket 連線已關閉，代碼：${event.code}，原因：${reason}`);

                    if (this.state === 'connecting') {
                        const err = new Error(`連線被關閉（代碼 ${event.code}：${reason}）`);
                        this._updateState('error');
                        if (this.callbacks.onError) {
                            this.callbacks.onError(err);
                        }
                        safeReject(err);
                    } else {
                        this._updateState('disconnected');
                    }
                };
            } catch (error) {
                this._clearConnectTimer();
                Logger.error('建立 WebSocket 連線失敗：', error);
                this._updateState('error');

                if (this.callbacks.onError) {
                    this.callbacks.onError(error);
                }
                safeReject(error);
            }
        });
    }

    /**
     * 清除連線超時計時器
     * @private
     */
    _clearConnectTimer() {
        if (this._connectTimer) {
            clearTimeout(this._connectTimer);
            this._connectTimer = null;
        }
    }

    /**
     * 發送 setup 訊息以初始化翻譯工作階段
     * 設定模型、回應模態、翻譯目標語言與轉錄選項
     *
     * @private
     */
    _sendSetup() {
        try {
            const setupMessage = {
                setup: {
                    model: CONFIG.MODEL_ID,
                    generationConfig: {
                        responseModalities: ['AUDIO'],
                        translationConfig: {
                            target_language_code: this.targetLang,
                            echo_target_language: false,
                        },
                    },
                    inputAudioTranscription: {},
                    outputAudioTranscription: {},
                },
            };

            this.ws.send(JSON.stringify(setupMessage));
            Logger.info('setup 訊息已發送，目標語言：', this.targetLang);
        } catch (error) {
            Logger.error('發送 setup 訊息失敗：', error);

            if (this.callbacks.onError) {
                this.callbacks.onError(error);
            }
        }
    }

    /**
     * 處理從伺服器接收到的 WebSocket 訊息
     * 解析 JSON 並根據訊息類型分派至對應回呼
     *
     * @private
     * @param {MessageEvent} event - WebSocket 訊息事件
     * @param {Function} [resolveConnect] - connect() Promise 的 resolve 函數
     */
    async _handleMessage(event, resolveConnect) {
        try {
            let rawData;
            if (event.data instanceof Blob) {
                rawData = await event.data.text();
            } else if (typeof event.data === 'string') {
                rawData = event.data;
            } else {
                rawData = new TextDecoder('utf-8').decode(event.data);
            }

            const message = JSON.parse(rawData);

            /** 檢查 setup 完成訊息 */
            if (message.setupComplete) {
                Logger.info('setup 已完成，工作階段就緒');
                this._clearConnectTimer();
                this._updateState('connected');
                if (resolveConnect) {
                    resolveConnect();
                }
                return;
            }

            /** 處理伺服器內容訊息 */
            if (message.serverContent) {
                const serverContent = message.serverContent;

                /** 處理模型回應（翻譯音訊） */
                if (serverContent.modelTurn && serverContent.modelTurn.parts) {
                    serverContent.modelTurn.parts.forEach((part) => {
                        if (part.inlineData && part.inlineData.data) {
                            if (this.callbacks.onAudio) {
                                this.callbacks.onAudio(part.inlineData.data);
                            }
                        }
                    });
                }

                /** 處理輸入語音轉錄（使用者說的原文） */
                if (serverContent.inputTranscription && serverContent.inputTranscription.text) {
                    if (this.callbacks.onInputTranscript) {
                        this.callbacks.onInputTranscript(serverContent.inputTranscription.text);
                    }
                }

                /** 處理輸出翻譯轉錄（翻譯後的文字） */
                if (serverContent.outputTranscription && serverContent.outputTranscription.text) {
                    if (this.callbacks.onOutputTranscript) {
                        this.callbacks.onOutputTranscript(serverContent.outputTranscription.text);
                    }
                }
            }

            /** 處理伺服器錯誤訊息 */
            if (message.error) {
                Logger.error('伺服器回傳錯誤：', message.error);
                const err = new Error(message.error.message || JSON.stringify(message.error));
                if (this.callbacks.onError) {
                    this.callbacks.onError(err);
                }
            }
        } catch (error) {
            Logger.error('解析 WebSocket 訊息失敗：', error, '原始資料：', event.data);
        }
    }

    /**
     * 發送音訊資料至伺服器
     * 僅在 WebSocket 處於開啟狀態時傳送
     *
     * @param {string} base64PcmData - Base64 編碼的 16-bit PCM 音訊資料
     */
    sendAudio(base64PcmData) {
        try {
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
                return;
            }

            const audioMessage = {
                realtimeInput: {
                    mediaChunks: [
                        {
                            mimeType: `audio/pcm;rate=${CONFIG.AUDIO.INPUT_SAMPLE_RATE}`,
                            data: base64PcmData,
                        },
                    ],
                },
            };

            this.ws.send(JSON.stringify(audioMessage));
        } catch (error) {
            Logger.error('傳送音訊資料失敗：', error);
        }
    }

    /**
     * 中斷 WebSocket 連線並重置狀態
     */
    disconnect() {
        try {
            this._clearConnectTimer();

            if (this.ws) {
                this.ws.onopen = null;
                this.ws.onmessage = null;
                this.ws.onerror = null;
                this.ws.onclose = null;

                if (this.ws.readyState === WebSocket.OPEN ||
                    this.ws.readyState === WebSocket.CONNECTING) {
                    this.ws.close();
                }

                this.ws = null;
            }

            this._updateState('disconnected');
            Logger.info('WebSocket 連線已中斷');
        } catch (error) {
            Logger.error('中斷 WebSocket 連線時發生錯誤：', error);
        }
    }

    /**
     * 檢查是否處於已連線狀態
     *
     * @returns {boolean} true 表示工作階段已建立且就緒
     */
    isConnected() {
        return this.state === 'connected';
    }

    /**
     * 更新連線狀態並觸發 onStateChange 回呼
     *
     * @private
     * @param {'disconnected'|'connecting'|'connected'|'error'} newState - 新的連線狀態
     */
    _updateState(newState) {
        const previousState = this.state;
        this.state = newState;

        Logger.info(`連線狀態變更：${previousState} → ${newState}`);

        if (this.callbacks.onStateChange) {
            this.callbacks.onStateChange(newState);
        }
    }
}
