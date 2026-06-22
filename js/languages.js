/**
 * @file languages.js
 * @description 支援語言清單與 DOM select 元素填充工具
 * 依賴：無（獨立模組）
 */

/**
 * 支援的語言清單
 * @type {Array<{code: string, name: string, nativeName: string}>}
 * @property {string} code - ISO 639-1 語言代碼
 * @property {string} name - 繁體中文顯示名稱
 * @property {string} nativeName - 該語言的原生名稱
 */
const LANGUAGES = Object.freeze([
    { code: 'zh-TW', name: '繁體中文', nativeName: '繁體中文' },
    { code: 'zh-CN', name: '簡體中文', nativeName: '简体中文' },
    { code: 'ja', name: '日文', nativeName: '日本語' },
    { code: 'en', name: '英文', nativeName: 'English' },
    { code: 'ko', name: '韓文', nativeName: '한국어' },
    { code: 'es', name: '西班牙文', nativeName: 'Español' },
    { code: 'fr', name: '法文', nativeName: 'Français' },
    { code: 'de', name: '德文', nativeName: 'Deutsch' },
    { code: 'pt', name: '葡萄牙文', nativeName: 'Português' },
    { code: 'it', name: '義大利文', nativeName: 'Italiano' },
    { code: 'ru', name: '俄文', nativeName: 'Русский' },
    { code: 'th', name: '泰文', nativeName: 'ไทย' },
    { code: 'vi', name: '越南文', nativeName: 'Tiếng Việt' },
    { code: 'ar', name: '阿拉伯文', nativeName: 'العربية' },
    { code: 'hi', name: '印地文', nativeName: 'हिन्दी' },
    { code: 'id', name: '印尼文', nativeName: 'Bahasa Indonesia' },
]);

/**
 * 將語言選項填入指定的 select 元素
 * 清空現有選項後，依據 LANGUAGES 清單逐一建立 option 元素
 *
 * @param {HTMLSelectElement} selectElement - 目標 select DOM 元素
 * @param {string} defaultCode - 預設選中的語言代碼（例如 'zh'）
 * @throws {Error} 當 selectElement 不是有效的 HTMLSelectElement 時拋出錯誤
 */
function populateLanguageSelect(selectElement, defaultCode) {
    if (!(selectElement instanceof HTMLSelectElement)) {
        Logger.error('populateLanguageSelect: 傳入的元素不是 HTMLSelectElement');
        return;
    }

    /** 清空現有選項 */
    selectElement.innerHTML = '';

    LANGUAGES.forEach((lang) => {
        const option = document.createElement('option');
        option.value = lang.code;
        option.textContent = `${lang.nativeName} (${lang.name})`;

        if (lang.code === defaultCode) {
            option.selected = true;
        }

        selectElement.appendChild(option);
    });

    Logger.info(`語言選單已填充，預設選中：${defaultCode}`);
}
