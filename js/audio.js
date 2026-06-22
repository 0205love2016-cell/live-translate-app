/**
 * @file audio.js
 * @description 麥克風輸入管理模組
 * 負責取得麥克風權限、建立 AudioContext 與 AudioWorklet 處理鏈路
 * 依賴：config.js（CONFIG, Logger）
 */

/**
 * 麥克風管理物件
 * 管理音訊擷取的完整生命週期：初始化 → 錄音 → 停止
 *
 * @namespace AudioManager
 */
const AudioManager = {
    /** @type {AudioContext|null} AudioContext 實例 */
    audioContext: null,

    /** @type {MediaStream|null} 麥克風媒體串流 */
    stream: null,

    /** @type {AudioWorkletNode|null} PCM 處理工作節點 */
    workletNode: null,

    /** @type {MediaStreamAudioSourceNode|null} 音訊來源節點 */
    sourceNode: null,

    /** @type {Function|null} PCM 資料回呼函數 */
    onPcmData: null,

    /**
     * 初始化麥克風與音訊處理鏈路
     * 流程：getUserMedia → AudioContext → AudioWorklet → 連接節點
     *
     * @param {Function} onPcmDataCallback - 接收 PCM 資料的回呼函數，參數為 ArrayBuffer
     * @returns {Promise<void>}
     * @throws {Error} 當麥克風權限被拒絕或 AudioWorklet 載入失敗時拋出錯誤
     */
    async init(onPcmDataCallback) {
        try {
            this.onPcmData = onPcmDataCallback;

            /** 步驟 1：取得麥克風權限 */
            try {
                this.stream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        channelCount: { ideal: CONFIG.AUDIO.CHANNELS },
                        sampleRate: { ideal: CONFIG.AUDIO.INPUT_SAMPLE_RATE },
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true,
                    },
                });
            } catch (err) {
                Logger.warn('以理想參數取得麥克風失敗，嘗試以預設參數取得：', err);
                this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            }
            Logger.info('麥克風權限已取得');

            /** 步驟 2：建立 AudioContext */
            this.audioContext = new AudioContext({
                sampleRate: CONFIG.AUDIO.INPUT_SAMPLE_RATE,
            });

            /**
             * iOS Safari 可能忽略指定的 sampleRate，使用硬體預設值（通常 48000Hz）。
             * 記錄實際取樣率，以便在 PCM Processor 中進行降頻取樣。
             */
            const actualRate = this.audioContext.sampleRate;
            const targetRate = CONFIG.AUDIO.INPUT_SAMPLE_RATE;
            if (actualRate !== targetRate) {
                Logger.warn(`AudioContext 實際取樣率（${actualRate}Hz）與目標（${targetRate}Hz）不同，將在 Worklet 中進行降頻取樣`);
            } else {
                Logger.info(`AudioContext 取樣率：${actualRate}Hz`);
            }

            /** 步驟 3：載入 AudioWorklet 模組 */
            await this.audioContext.audioWorklet.addModule('audio-worklet/pcm-processor.js');
            Logger.info('PCM 處理器模組已載入');

            /** 步驟 4：建立 AudioWorkletNode */
            this.workletNode = new AudioWorkletNode(this.audioContext, 'pcm-processor');

            /** 步驟 5：將取樣率資訊傳送至 Worklet，啟用降頻取樣 */
            this.workletNode.port.postMessage({
                type: 'init',
                actualSampleRate: actualRate,
                targetSampleRate: targetRate,
            });

            /** 步驟 6：設定 PCM 資料接收回呼 */
            this.workletNode.port.onmessage = (event) => {
                if (this.onPcmData) {
                    this.onPcmData(event.data);
                }
            };

            /** 步驟 7：建立來源節點並連接處理鏈路 */
            this.sourceNode = this.audioContext.createMediaStreamSource(this.stream);
            this.sourceNode.connect(this.workletNode);

            Logger.info('音訊處理鏈路已建立，開始錄音');
        } catch (error) {
            Logger.error('麥克風初始化失敗：', error);
            this.stop();
            throw error;
        }
    },

    /**
     * 停止錄音並釋放所有音訊資源
     * 確保所有節點斷開連接、串流軌道停止、AudioContext 關閉
     */
    stop() {
        try {
            if (this.stream) {
                this.stream.getTracks().forEach((track) => track.stop());
                this.stream = null;
                Logger.info('媒體串流已停止');
            }

            if (this.sourceNode) {
                this.sourceNode.disconnect();
                this.sourceNode = null;
            }

            if (this.workletNode) {
                this.workletNode.disconnect();
                this.workletNode.port.onmessage = null;
                this.workletNode = null;
            }

            if (this.audioContext) {
                this.audioContext.close();
                this.audioContext = null;
            }

            this.onPcmData = null;
            Logger.info('音訊資源已全部釋放');
        } catch (error) {
            Logger.error('停止錄音時發生錯誤：', error);
        }
    },

    /**
     * 檢查是否正在錄音
     *
     * @returns {boolean} true 表示麥克風正在擷取音訊
     */
    isActive() {
        return (
            this.audioContext !== null &&
            this.audioContext.state === 'running' &&
            this.stream !== null &&
            this.stream.active
        );
    },
};
