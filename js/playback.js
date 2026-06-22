/**
 * @file playback.js
 * @description 音訊播放佇列管理模組
 * 負責將 Base64 編碼的 PCM 音訊資料解碼、轉換並依序播放
 * 依賴：config.js（CONFIG, Logger）
 */

/**
 * Base64 字串轉換為 ArrayBuffer
 *
 * @param {string} base64 - Base64 編碼字串
 * @returns {ArrayBuffer} 解碼後的 ArrayBuffer
 */
function base64ToArrayBuffer(base64) {
    const binaryString = atob(base64);
    const length = binaryString.length;
    const bytes = new Uint8Array(length);

    for (let i = 0; i < length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }

    return bytes.buffer;
}

/**
 * ArrayBuffer 轉換為 Base64 字串
 *
 * @param {ArrayBuffer} buffer - 要編碼的 ArrayBuffer
 * @returns {string} Base64 編碼字串
 */
function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binaryString = '';

    for (let i = 0; i < bytes.length; i++) {
        binaryString += String.fromCharCode(bytes[i]);
    }

    return btoa(binaryString);
}

/**
 * 音訊播放佇列
 * 將接收到的 Base64 PCM 音訊資料依序解碼、轉換並播放
 * 使用佇列機制確保音訊片段不重疊
 *
 * @class AudioPlaybackQueue
 */
class AudioPlaybackQueue {
    /**
     * 建立播放佇列實例
     * 初始化 AudioContext 與 GainNode
     */
    constructor() {
        /** @type {AudioContext} 播放用 AudioContext */
        this.audioContext = new AudioContext({
            sampleRate: CONFIG.AUDIO.OUTPUT_SAMPLE_RATE,
        });

        /** @type {AudioBuffer[]} 待播放的 AudioBuffer 佇列 */
        this.queue = [];

        /** @type {boolean} 是否正在播放 */
        this.isPlaying = false;

        /** @type {AudioBufferSourceNode|null} 當前播放中的來源節點 */
        this.currentSource = null;

        /** @type {GainNode} 音量控制節點 */
        this.gainNode = this.audioContext.createGain();
        this.gainNode.connect(this.audioContext.destination);

        Logger.info('AudioPlaybackQueue 已初始化');
    }

    /**
     * 將 Base64 編碼的 PCM 資料加入播放佇列
     * 解碼流程：Base64 → Uint8Array → Int16Array → Float32Array → AudioBuffer
     *
     * @param {string} base64PcmData - Base64 編碼的 16-bit PCM 資料
     */
    enqueue(base64PcmData) {
        try {
            /** 步驟 1：Base64 解碼為 ArrayBuffer */
            const arrayBuffer = base64ToArrayBuffer(base64PcmData);

            /** 步驟 2：建立 Int16Array 視圖 */
            const int16Data = new Int16Array(arrayBuffer);

            /** 步驟 3：Int16 轉 Float32（正規化至 [-1, 1] 範圍） */
            const float32Data = new Float32Array(int16Data.length);
            for (let i = 0; i < int16Data.length; i++) {
                float32Data[i] = int16Data[i] / 0x8000;
            }

            /** 步驟 4：建立 AudioBuffer 並寫入資料 */
            const audioBuffer = this.audioContext.createBuffer(
                CONFIG.AUDIO.CHANNELS,
                float32Data.length,
                CONFIG.AUDIO.OUTPUT_SAMPLE_RATE
            );
            audioBuffer.copyToChannel(float32Data, 0);

            /** 步驟 5：加入佇列 */
            this.queue.push(audioBuffer);

            /** 步驟 6：若未在播放中，啟動播放 */
            if (!this.isPlaying) {
                this._playNext();
            }
        } catch (error) {
            Logger.error('音訊入列失敗：', error);
        }
    }

    /**
     * 播放佇列中的下一個 AudioBuffer
     * 遞迴呼叫自身直到佇列清空
     *
     * @private
     */
    async _playNext() {
        if (this.queue.length === 0) {
            this.isPlaying = false;
            this.currentSource = null;
            return;
        }

        try {
            this.isPlaying = true;

            /** 從佇列取出第一個 AudioBuffer */
            const audioBuffer = this.queue.shift();

            /** 建立 BufferSource 節點 */
            const source = this.audioContext.createBufferSource();
            source.buffer = audioBuffer;
            this.currentSource = source;

            /** 連接至 GainNode（GainNode 已連接至 destination） */
            source.connect(this.gainNode);

            /** 播放結束後自動播放下一個 */
            source.onended = () => {
                this._playNext();
            };

            /** 確保 AudioContext 處於運行狀態（瀏覽器自動暫停政策） */
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }

            source.start();
        } catch (error) {
            Logger.error('播放音訊失敗：', error);
            this.isPlaying = false;
            this.currentSource = null;
        }
    }

    /**
     * 設定播放音量
     *
     * @param {number} value - 音量值，範圍 0（靜音）至 1（最大）
     */
    setVolume(value) {
        const clampedValue = Math.max(0, Math.min(1, value));
        this.gainNode.gain.value = clampedValue;
        Logger.info(`播放音量已設定為：${clampedValue}`);
    }

    /**
     * 清空播放佇列並停止當前播放
     */
    clear() {
        try {
            this.queue = [];

            if (this.currentSource) {
                this.currentSource.onended = null;
                this.currentSource.stop();
                this.currentSource.disconnect();
                this.currentSource = null;
            }

            this.isPlaying = false;
            Logger.info('播放佇列已清空');
        } catch (error) {
            Logger.error('清空播放佇列時發生錯誤：', error);
        }
    }

    /**
     * 銷毀播放佇列，釋放 AudioContext 資源
     * 呼叫後此實例不可再使用
     */
    destroy() {
        try {
            this.clear();

            if (this.audioContext) {
                this.audioContext.close();
                this.audioContext = null;
            }

            this.gainNode = null;
            Logger.info('AudioPlaybackQueue 已銷毀');
        } catch (error) {
            Logger.error('銷毀 AudioPlaybackQueue 時發生錯誤：', error);
        }
    }
}
