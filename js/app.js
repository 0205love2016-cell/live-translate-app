/**
 * @fileoverview 即時翻譯 APP 主控制器
 *
 * 管理應用程式生命週期：
 * 1. 初始化 UI 元件（語言選擇器、按鈕事件）
 * 2. 按鈕切換 → 建立/斷開雙 WebSocket 連線 + 麥克風
 * 3. 將翻譯結果（音訊 + 文字）路由至對應面板
 * 4. 語言切換 → 重建對應 WebSocket
 */

/* eslint-disable no-unused-vars */
/* 依賴全域物件：CONFIG, Logger, LANGUAGES, populateLanguageSelect,
   AudioManager, AudioPlaybackQueue, arrayBufferToBase64,
   GeminiLiveSession */

/**
 * 應用程式狀態枚舉
 * @readonly
 * @enum {string}
 */
const AppState = Object.freeze({
    IDLE: 'idle',
    CONNECTING: 'connecting',
    ACTIVE: 'active',
    ERROR: 'error',
});

/**
 * 主應用程式控制器
 * @namespace
 */
const App = (() => {
    /** @type {string} 當前應用程式狀態 */
    let currentState = AppState.IDLE;

    /** @type {GeminiLiveSession|null} WebSocket A：自己語言 → 對方語言 */
    let sessionA = null;

    /** @type {GeminiLiveSession|null} WebSocket B：對方語言 → 自己語言 */
    let sessionB = null;

    /** @type {AudioPlaybackQueue|null} 上半區播放佇列（翻譯後的對方語言） */
    let playbackPartner = null;

    /** @type {AudioPlaybackQueue|null} 下半區播放佇列（翻譯後的自己語言） */
    let playbackSelf = null;

    // DOM 元素參照
    /** @type {HTMLButtonElement} */
    let toggleBtn = null;
    /** @type {HTMLSelectElement} */
    let selfLangSelect = null;
    /** @type {HTMLSelectElement} */
    let partnerLangSelect = null;
    /** @type {HTMLDivElement} */
    let partnerTranscript = null;
    /** @type {HTMLDivElement} */
    let selfTranscript = null;
    /** @type {HTMLSpanElement} */
    let connectionStatus = null;
    /** @type {HTMLDivElement} */
    let partnerStatusDot = null;
    /** @type {HTMLDivElement} */
    let selfStatusDot = null;
    /** @type {HTMLButtonElement} */
    let partnerMuteBtn = null;
    /** @type {HTMLButtonElement} */
    let selfMuteBtn = null;

    /**
     * 初始化應用程式
     * 綁定 DOM 參照與事件監聽器
     */
    function init() {
        try {
            _bindDomReferences();
            _populateSelects();
            _bindEvents();
            _updateUI();

            /**
             * 預設將「我的語言」的語音播放設為靜音
             * 因為單一裝置只有一支麥克風，Session B 收到自己的聲音會產生回音
             */
            if (selfMuteBtn) {
                selfMuteBtn.setAttribute('data-muted', 'true');
            }
            if (partnerMuteBtn) {
                partnerMuteBtn.setAttribute('data-muted', 'false');
            }

            Logger.info('[App] 初始化完成');
        } catch (err) {
            Logger.error('[App] 初始化失敗', err);
        }
    }

    /**
     * 綁定 DOM 元素參照
     * @private
     */
    function _bindDomReferences() {
        toggleBtn = document.getElementById('toggle-btn');
        selfLangSelect = document.getElementById('self-lang-select');
        partnerLangSelect = document.getElementById('partner-lang-select');
        partnerTranscript = document.getElementById('partner-transcript');
        selfTranscript = document.getElementById('self-transcript');
        connectionStatus = document.getElementById('connection-status');
        partnerStatusDot = document.getElementById('partner-status');
        selfStatusDot = document.getElementById('self-status');
        partnerMuteBtn = document.getElementById('partner-mute-btn');
        selfMuteBtn = document.getElementById('self-mute-btn');
    }

    /**
     * 填充語言選擇器
     * @private
     */
    function _populateSelects() {
        populateLanguageSelect(selfLangSelect, CONFIG.DEFAULTS.SELF_LANG);
        populateLanguageSelect(partnerLangSelect, CONFIG.DEFAULTS.PARTNER_LANG);
    }

    /**
     * 綁定 UI 事件監聽
     * @private
     */
    function _bindEvents() {
        toggleBtn.addEventListener('click', _handleToggle);
        selfLangSelect.addEventListener('change', _handleSelfLangChange);
        partnerLangSelect.addEventListener('change', _handlePartnerLangChange);
        if (partnerMuteBtn) partnerMuteBtn.addEventListener('click', _handlePartnerMuteToggle);
        if (selfMuteBtn) selfMuteBtn.addEventListener('click', _handleSelfMuteToggle);
    }

    /**
     * 處理開始/停止按鈕切換
     * @private
     */
    async function _handleToggle() {
        if (currentState === AppState.IDLE || currentState === AppState.ERROR) {
            await _startTranslation();
        } else if (currentState === AppState.ACTIVE || currentState === AppState.CONNECTING) {
            _stopTranslation();
        }
    }

    /**
     * 切換對方面板的靜音狀態
     * @private
     */
    function _handlePartnerMuteToggle() {
        if (!partnerMuteBtn) return;
        const isMuted = partnerMuteBtn.getAttribute('data-muted') === 'true';
        partnerMuteBtn.setAttribute('data-muted', String(!isMuted));
    }

    /**
     * 切換自己面板的靜音狀態
     * @private
     */
    function _handleSelfMuteToggle() {
        if (!selfMuteBtn) return;
        const isMuted = selfMuteBtn.getAttribute('data-muted') === 'true';
        selfMuteBtn.setAttribute('data-muted', String(!isMuted));
    }

    /**
     * 啟動翻譯流程
     * 1. 建立雙 WebSocket 連線
     * 2. 啟動麥克風
     * 3. 初始化播放佇列
     * @private
     */
    async function _startTranslation() {
        try {
            _setState(AppState.CONNECTING);
            _clearTranscripts();

            const selfLang = selfLangSelect.value;
            const partnerLang = partnerLangSelect.value;

            // 初始化播放佇列
            playbackPartner = new AudioPlaybackQueue();
            playbackSelf = new AudioPlaybackQueue();

            // WebSocket A：自己說 → 翻譯成對方語言 → 上半區顯示
            sessionA = new GeminiLiveSession(partnerLang, {
                onAudio: (base64Data) => {
                    try {
                        const isMuted = partnerMuteBtn && partnerMuteBtn.getAttribute('data-muted') === 'true';
                        if (!isMuted && playbackPartner) {
                            playbackPartner.enqueue(base64Data);
                        }
                    } catch (err) {
                        Logger.error('[App] 播放對方音訊失敗', err);
                    }
                },
                onInputTranscript: (text) => {
                    // 自己說的原文（不顯示在上半，保留供除錯）
                    Logger.info('[App] 輸入轉寫 (A):', text);
                },
                onOutputTranscript: (text) => {
                    // 翻譯後文字 → 顯示在上半區（對方看）
                    _appendTranscript(partnerTranscript, text, 'translated');
                },
                onStateChange: (state) => {
                    _updateStatusDot(partnerStatusDot, state);
                    _checkBothConnected();
                },
                onError: (err) => {
                    Logger.error('[App] WebSocket A 錯誤', err);
                    _handleConnectionError(err.message || 'WebSocket A 錯誤');
                },
            });

            // WebSocket B：對方說 → 翻譯成自己語言 → 下半區顯示
            sessionB = new GeminiLiveSession(selfLang, {
                onAudio: (base64Data) => {
                    try {
                        const isMuted = selfMuteBtn && selfMuteBtn.getAttribute('data-muted') === 'true';
                        if (!isMuted && playbackSelf) {
                            playbackSelf.enqueue(base64Data);
                        }
                    } catch (err) {
                        Logger.error('[App] 播放自己音訊失敗', err);
                    }
                },
                onInputTranscript: (text) => {
                    // 對方說的原文（不顯示在下半，保留供除錯）
                    Logger.info('[App] 輸入轉寫 (B):', text);
                },
                onOutputTranscript: (text) => {
                    // 翻譯後文字 → 顯示在下半區（自己看）
                    _appendTranscript(selfTranscript, text, 'translated');
                },
                onStateChange: (state) => {
                    _updateStatusDot(selfStatusDot, state);
                    _checkBothConnected();
                },
                onError: (err) => {
                    Logger.error('[App] WebSocket B 錯誤', err);
                    _handleConnectionError(err.message || 'WebSocket B 錯誤');
                },
            });

            // 同時建立兩條 WebSocket
            await Promise.all([
                sessionA.connect(),
                sessionB.connect(),
            ]);

            // 啟動麥克風，PCM 資料同時送往兩條 WebSocket
            await AudioManager.init((pcmBuffer) => {
                try {
                    const base64 = arrayBufferToBase64(pcmBuffer);
                    if (sessionA && sessionA.isConnected()) {
                        sessionA.sendAudio(base64);
                    }
                    if (sessionB && sessionB.isConnected()) {
                        sessionB.sendAudio(base64);
                    }
                } catch (err) {
                    Logger.error('[App] 發送音訊失敗', err);
                }
            });

        } catch (err) {
            Logger.error('[App] 啟動翻譯失敗', err);
            _handleConnectionError(err.message);
        }
    }

    /**
     * 停止翻譯流程
     * 關閉所有連線與音訊資源
     * @private
     */
    function _stopTranslation() {
        try {
            AudioManager.stop();

            if (sessionA) {
                sessionA.disconnect();
                sessionA = null;
            }
            if (sessionB) {
                sessionB.disconnect();
                sessionB = null;
            }
            if (playbackPartner) {
                playbackPartner.destroy();
                playbackPartner = null;
            }
            if (playbackSelf) {
                playbackSelf.destroy();
                playbackSelf = null;
            }

            _setState(AppState.IDLE);
            _updateStatusDot(partnerStatusDot, 'disconnected');
            _updateStatusDot(selfStatusDot, 'disconnected');
            Logger.info('[App] 翻譯已停止');
        } catch (err) {
            Logger.error('[App] 停止翻譯時發生錯誤', err);
            _setState(AppState.IDLE);
        }
    }

    /**
     * 檢查兩條 WebSocket 是否都已連線
     * 若是，切換狀態為 ACTIVE
     * @private
     */
    function _checkBothConnected() {
        if (sessionA && sessionA.isConnected() && sessionB && sessionB.isConnected()) {
            _setState(AppState.ACTIVE);
        }
    }

    /**
     * 處理自己語言切換事件
     * 需重建 WebSocket B（對方語言 → 自己語言）
     * @private
     */
    async function _handleSelfLangChange() {
        if (currentState !== AppState.ACTIVE) {
            return;
        }

        try {
            const newSelfLang = selfLangSelect.value;
            Logger.info('[App] 自己語言切換為:', newSelfLang);

            if (sessionB) {
                sessionB.disconnect();
            }

            sessionB = new GeminiLiveSession(newSelfLang, {
                onAudio: (base64Data) => {
                    try {
                        const isMuted = selfMuteBtn && selfMuteBtn.getAttribute('data-muted') === 'true';
                        if (!isMuted && playbackSelf) {
                            playbackSelf.enqueue(base64Data);
                        }
                    } catch (err) {
                        Logger.error('[App] 播放自己音訊失敗', err);
                    }
                },
                onInputTranscript: (text) => {
                    Logger.info('[App] 輸入轉寫 (B):', text);
                },
                onOutputTranscript: (text) => {
                    _appendTranscript(selfTranscript, text, 'translated');
                },
                onStateChange: (state) => {
                    _updateStatusDot(selfStatusDot, state);
                },
                onError: (err) => {
                    Logger.error('[App] WebSocket B 重建錯誤', err);
                },
            });

            await sessionB.connect();
        } catch (err) {
            Logger.error('[App] 語言切換失敗', err);
        }
    }

    /**
     * 處理對方語言切換事件
     * 需重建 WebSocket A（自己語言 → 對方語言）
     * @private
     */
    async function _handlePartnerLangChange() {
        if (currentState !== AppState.ACTIVE) {
            return;
        }

        try {
            const newPartnerLang = partnerLangSelect.value;
            Logger.info('[App] 對方語言切換為:', newPartnerLang);

            if (sessionA) {
                sessionA.disconnect();
            }

            sessionA = new GeminiLiveSession(newPartnerLang, {
                onAudio: (base64Data) => {
                    try {
                        const isMuted = partnerMuteBtn && partnerMuteBtn.getAttribute('data-muted') === 'true';
                        if (!isMuted && playbackPartner) {
                            playbackPartner.enqueue(base64Data);
                        }
                    } catch (err) {
                        Logger.error('[App] 播放對方音訊失敗', err);
                    }
                },
                onInputTranscript: (text) => {
                    Logger.info('[App] 輸入轉寫 (A):', text);
                },
                onOutputTranscript: (text) => {
                    _appendTranscript(partnerTranscript, text, 'translated');
                },
                onStateChange: (state) => {
                    _updateStatusDot(partnerStatusDot, state);
                },
                onError: (err) => {
                    Logger.error('[App] WebSocket A 重建錯誤', err);
                },
            });

            await sessionA.connect();
        } catch (err) {
            Logger.error('[App] 語言切換失敗', err);
        }
    }

    /**
     * 處理連線錯誤
     * @param {string} message - 錯誤訊息
     * @private
     */
    function _handleConnectionError(message) {
        _stopTranslation();
        currentState = AppState.ERROR;
        _updateUI();
        _updateConnectionText(`錯誤：${message}`);
        // 在兩個面板都顯示錯誤訊息，方便除錯
        _appendTranscript(selfTranscript, `[錯誤] ${message}`, 'error');
        _appendTranscript(partnerTranscript, `[錯誤] ${message}`, 'error');
    }

    // ========== UI 更新方法 ==========

    /**
     * 設定應用程式狀態並更新 UI
     * @param {string} newState - 新狀態值
     * @private
     */
    function _setState(newState) {
        currentState = newState;
        _updateUI();
        Logger.info('[App] 狀態切換:', newState);
    }

    /**
     * 根據當前狀態更新所有 UI 元件
     * @private
     */
    function _updateUI() {
        if (!toggleBtn) {
            return;
        }

        switch (currentState) {
            case AppState.IDLE:
                toggleBtn.classList.remove('active');
                toggleBtn.disabled = false;
                _updateConnectionText('點擊開始');
                break;

            case AppState.CONNECTING:
                toggleBtn.classList.add('active');
                toggleBtn.disabled = false;
                _updateConnectionText('連線中...');
                break;

            case AppState.ACTIVE:
                toggleBtn.classList.add('active');
                toggleBtn.disabled = false;
                _updateConnectionText('翻譯中...');
                break;

            case AppState.ERROR:
                toggleBtn.classList.remove('active');
                toggleBtn.disabled = false;
                _updateConnectionText('發生錯誤，點擊重試');
                break;
        }
    }

    /**
     * 更新連線狀態文字
     * @param {string} text - 顯示文字
     * @private
     */
    function _updateConnectionText(text) {
        if (connectionStatus) {
            connectionStatus.textContent = text;
        }
    }

    /**
     * 更新狀態指示燈
     * @param {HTMLElement} dotElement - 狀態指示 DOM 元素
     * @param {string} state - 'connected' | 'connecting' | 'disconnected' | 'error'
     * @private
     */
    function _updateStatusDot(dotElement, state) {
        if (!dotElement) {
            return;
        }
        dotElement.className = 'status-indicator';
        dotElement.classList.add(state);
    }

    /**
     * 在指定面板新增翻譯文字
     * 超過上限時移除最舊的訊息
     * @param {HTMLDivElement} container - 目標容器
     * @param {string} text - 翻譯文字
     * @param {string} type - 'translated' | 'original'
     * @private
     */
    function _appendTranscript(container, text, type) {
        if (!container || !text || !text.trim()) {
            return;
        }

        const p = document.createElement('p');
        p.classList.add('transcript-line', type);
        p.textContent = text;

        container.appendChild(p);

        // 移除超出上限的舊訊息
        while (container.children.length > CONFIG.UI.MAX_TRANSCRIPT_LINES) {
            container.removeChild(container.firstChild);
        }

        // 自動滾動至底部
        requestAnimationFrame(() => {
            container.scrollTop = container.scrollHeight;
        });
    }

    /**
     * 清空所有翻譯文字區域
     * @private
     */
    function _clearTranscripts() {
        if (partnerTranscript) {
            partnerTranscript.innerHTML = '';
        }
        if (selfTranscript) {
            selfTranscript.innerHTML = '';
        }
    }

    return { init };
})();

// DOM 載入完成後初始化
document.addEventListener('DOMContentLoaded', () => {
    App.init();
});
