/**
 * @file pcm-processor.js
 * @description AudioWorklet 處理器，將 Float32 音訊資料轉換為 16-bit PCM Int16Array
 * 支援降頻取樣（Downsampling），解決 iOS Safari 無法指定 AudioContext 取樣率的問題
 * 此檔案在 AudioWorklet 執行緒中運行，無法存取 DOM 或主執行緒全域物件
 */

/**
 * PCM 處理器
 * 接收 Float32 音訊輸入，進行降頻取樣（若需要），轉換為 16-bit PCM
 * 並透過 MessagePort 傳送至主執行緒
 *
 * @extends AudioWorkletProcessor
 */
class PcmProcessor extends AudioWorkletProcessor {
    constructor() {
        super();

        /** @type {number} 裝置實際取樣率 */
        this._actualSampleRate = 16000;

        /** @type {number} API 所需的目標取樣率 */
        this._targetSampleRate = 16000;

        /** @type {number} 降頻取樣比率（actualRate / targetRate） */
        this._resampleRatio = 1;

        /** @type {boolean} 是否需要降頻取樣 */
        this._needsResample = false;

        /**
         * 接收主執行緒傳來的初始化設定
         * 包含實際取樣率與目標取樣率
         */
        this.port.onmessage = (event) => {
            if (event.data && event.data.type === 'init') {
                this._actualSampleRate = event.data.actualSampleRate;
                this._targetSampleRate = event.data.targetSampleRate;
                this._resampleRatio = this._actualSampleRate / this._targetSampleRate;
                this._needsResample = Math.abs(this._resampleRatio - 1) > 0.01;
            }
        };
    }

    /**
     * 處理音訊資料
     * 每次音訊渲染量子（通常 128 個樣本）呼叫一次
     *
     * @param {Float32Array[][]} inputs - 輸入音訊資料陣列
     * @param {Float32Array[][]} outputs - 輸出音訊資料陣列（本處理器不使用）
     * @param {Object} parameters - AudioParam 參數（本處理器不使用）
     * @returns {boolean} 回傳 true 以保持處理器存活
     */
    process(inputs, outputs, parameters) {
        const input = inputs[0];

        if (input && input.length > 0 && input[0].length > 0) {
            let float32Data = input[0];

            /**
             * 若實際取樣率與目標取樣率不同，進行降頻取樣
             * 使用線性插值（Linear Interpolation）確保音質平滑
             */
            if (this._needsResample) {
                const outputLength = Math.round(float32Data.length / this._resampleRatio);
                const resampled = new Float32Array(outputLength);

                for (let i = 0; i < outputLength; i++) {
                    /** 計算在原始資料中的對應位置 */
                    const srcIndex = i * this._resampleRatio;
                    const srcIndexFloor = Math.floor(srcIndex);
                    const srcIndexCeil = Math.min(srcIndexFloor + 1, float32Data.length - 1);
                    const fraction = srcIndex - srcIndexFloor;

                    /** 線性插值 */
                    resampled[i] = float32Data[srcIndexFloor] * (1 - fraction) +
                                   float32Data[srcIndexCeil] * fraction;
                }

                float32Data = resampled;
            }

            /** 將 Float32 轉換為 Int16 PCM */
            const int16Data = new Int16Array(float32Data.length);

            for (let i = 0; i < float32Data.length; i++) {
                /** 將值限制在 [-1, 1] 範圍內 */
                const s = Math.max(-1, Math.min(1, float32Data[i]));
                /** 負值乘以 0x8000（32768），正值乘以 0x7FFF（32767） */
                int16Data[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
            }

            /** 使用 transferable 傳送，避免記憶體複製開銷 */
            this.port.postMessage(int16Data.buffer, [int16Data.buffer]);
        }

        return true;
    }
}

registerProcessor('pcm-processor', PcmProcessor);
