import { extension_settings } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';

const MODULE = 'simplePersona';
const THEMES = ['soft', 'polaroid', 'circle', 'magazine', 'sticker', 'tcg', 'crystal-glass-light', 'heart-pink', 'heart-sky', 'bare-white', 'bare-black'];
const RETIRED_THEMES = {
    paper: 'soft',
    glass: 'crystal-glass-light',
    'bubble-pink': 'heart-pink',
    'bubble-sky': 'heart-sky',
};

const defaultSettings = {
    enabled: true,
    showCurrentBar: true,
    hidePersonaTitles: false,
    theme: 'soft',
    useCustomAccent: false,
    accentColor: '#c8a0e6',
    useCustomCardColor: false,
    cardColor: '#8a8aa0',
    cardMin: 105,
    avatarScale: 100,
    avatarVh: 100,
};

function getSettings() {
    if (!extension_settings[MODULE]) {
        extension_settings[MODULE] = structuredClone(defaultSettings);
    }
    // fill any missing keys after an update
    for (const key of Object.keys(defaultSettings)) {
        if (extension_settings[MODULE][key] === undefined) {
            extension_settings[MODULE][key] = defaultSettings[key];
        }
    }
    const settings = extension_settings[MODULE];
    if (!THEMES.includes(settings.theme)) {
        settings.theme = RETIRED_THEMES[settings.theme] || defaultSettings.theme;
        saveSettingsDebounced();
    }
    return settings;
}

/** Write a class / CSS var only when it actually changes (avoids needless style recalcs). */
function setVar(el, name, val) {
    if (el.style.getPropertyValue(name) !== val) el.style.setProperty(name, val);
}
function clearVar(el, name) {
    if (el.style.getPropertyValue(name)) el.style.removeProperty(name);
}
function setClass(el, cls, on) {
    if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
}

/** Apply the current theme preset + accent color to one element. */
function applyThemeToEl(el) {
    if (!el) return;
    const settings = getSettings();
    for (const t of [...THEMES, ...Object.keys(RETIRED_THEMES)]) {
        setClass(el, 'sp-theme-' + t, settings.theme === t);
    }
    if (settings.useCustomAccent && settings.accentColor) {
        setVar(el, '--sp-accent', settings.accentColor);
    } else {
        clearVar(el, '--sp-accent');
    }
    // Normal (unselected) card color — a visible-but-soft tint of the
    // chosen color, overriding the theme's default card background.
    if (settings.useCustomCardColor && settings.cardColor) {
        setVar(el, '--sp-card-bg',
            `color-mix(in srgb, ${settings.cardColor} 20%, transparent)`);
        setVar(el, '--sp-card-bg-hover',
            `color-mix(in srgb, ${settings.cardColor} 32%, transparent)`);
    } else {
        clearVar(el, '--sp-card-bg');
        clearVar(el, '--sp-card-bg-hover');
    }
    // Size controls: card min-width (density) + avatar scale.
    setVar(el, '--sp-card-min', (settings.cardMin || 105) + 'px');
    setVar(el, '--sp-avatar-scale', (settings.avatarScale || 96) + '%');
    setVar(el, '--sp-avatar-vh', String(settings.avatarVh || 100));
}

/** Apply theme to both the grid block and the current-persona bar. */
function applyTheme() {
    const block = document.getElementById('user_avatar_block');
    applyThemeToEl(block);
    if (block) setClass(block, 'sp-hide-titles', !!getSettings().hidePersonaTitles);
    applyThemeToEl(document.getElementById('sp-current-bar'));
}

/** Toggle the reskin class on the persona block. */
function applyEnabledState() {
    const settings = getSettings();
    const block = document.getElementById('user_avatar_block');
    if (!block) return;
    setClass(block, 'sp-enabled', !!settings.enabled);
    if (!settings.enabled) {
        removeCurrentBar();
    } else {
        syncCurrentBar();
        applyTheme();
    }
}

function removeCurrentBar() {
    document.getElementById('sp-current-bar')?.remove();
}

/**
 * Build / update the "current persona" bar and place it above the
 * persona list, right under the search row. Reads directly from the
 * card that ST has already marked `.selected`, so it needs no access
 * to internal persona state.
 */
function syncCurrentBar() {
    const settings = getSettings();
    const block = document.getElementById('user_avatar_block');
    if (!block || !settings.enabled || !settings.showCurrentBar) {
        removeCurrentBar();
        return;
    }

    const selected = block.querySelector('.avatar-container.selected');
    if (!selected) {
        removeCurrentBar();
        return;
    }

    const imgSrc = selected.querySelector('.avatar img')?.getAttribute('src') || '';
    const name = selected.querySelector('.ch_name')?.textContent?.trim() || '';

    let bar = document.getElementById('sp-current-bar');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'sp-current-bar';
        bar.innerHTML = `
            <img class="sp-current-avatar" src="" alt="">
            <div class="sp-current-text">
                <div class="sp-current-label" data-i18n="Current persona">Current persona</div>
                <div class="sp-current-name"></div>
            </div>
        `;
        // Clicking the bar scrolls to the active card.
        bar.addEventListener('click', () => {
            const active = block.querySelector('.avatar-container.selected');
            active?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
        // Insert directly before the persona list block.
        block.parentElement?.insertBefore(bar, block);
        applyThemeToEl(bar);
    }

    const barImg = bar.querySelector('.sp-current-avatar');
    if (barImg.getAttribute('src') !== imgSrc) barImg.setAttribute('src', imgSrc);
    const barName = bar.querySelector('.sp-current-name');
    if (barName.textContent !== name) barName.textContent = name;
}

/**
 * Coalesce refresh requests into ONE run per frame. ST re-renders the
 * list card by card, which used to fire the full refresh over and over.
 */
let syncRaf = 0;
function scheduleRefresh() {
    if (syncRaf) return;
    syncRaf = requestAnimationFrame(() => {
        syncRaf = 0;
        const block = document.getElementById('user_avatar_block');
        if (!block) return;
        const settings = getSettings();
        setClass(block, 'sp-enabled', !!settings.enabled);
        applyTheme();
        syncCurrentBar();
    });
}

/** Watch the persona list for re-renders / selection changes. */
function observeBlock() {
    const block = document.getElementById('user_avatar_block');
    if (!block) return;

    const observer = new MutationObserver((records) => {
        // List content changed -> always refresh. Class changes only matter
        // on the block itself (ST rebuilt it) or on a card (`selected`);
        // class flips on other descendants are ignored.
        for (const r of records) {
            if (r.type === 'childList'
                || r.target === block
                || r.target.classList?.contains('avatar-container')) {
                scheduleRefresh();
                return;
            }
        }
    });

    observer.observe(block, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
    });
}

async function addSettingsPanel() {
    // Never add the panel twice.
    if (document.getElementById('sp-enabled')) return;

    const settings = getSettings();
    const html = `
    <div class="simple-persona-settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Simple Persona</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <label class="simple-setting-row" for="sp-enabled">
                    <span>카드 그리드 사용</span>
                    <input id="sp-enabled" type="checkbox" role="switch">
                </label>
                <fieldset id="sp-controls" class="simple-setting-controls" aria-label="카드 표시 설정">
                    <label class="simple-setting-row" for="sp-show-current-bar">
                        <span>현재 페르소나 표시</span>
                        <input id="sp-show-current-bar" type="checkbox" role="switch">
                    </label>
                    <label class="simple-setting-row" for="sp-theme">
                        <span>테마</span>
                        <select id="sp-theme" class="text_pole">
                            <option value="soft">Soft (기본)</option>
                            <option value="polaroid">Polaroid</option>
                            <option value="circle">Circle</option>
                            <option value="magazine">Magazine</option>
                            <option value="sticker">Sticker</option>
                            <option value="tcg">Trading Card</option>
                            <option value="crystal-glass-light">Crystal Glass Light</option>
                            <option value="heart-pink">Heart Pink 💕</option>
                            <option value="heart-sky">Heart Sky 💙</option>
                            <option value="bare-white">Bare White ⬜</option>
                            <option value="bare-black">Bare Black ⬛</option>
                        </select>
                    </label>
                    <label class="simple-setting-row" for="sp-hide-titles">
                        <span>페르소나 타이틀 숨기기</span>
                        <input id="sp-hide-titles" type="checkbox" role="switch">
                    </label>
                    <div class="simple-setting-size">
                        <div class="simple-setting-size-label">
                            <label for="sp-card-min">카드 크기</label>
                            <output id="sp-card-min-value" for="sp-card-min"></output>
                        </div>
                        <input id="sp-card-min" type="range" min="30" max="200" step="5">
                    </div>
                    <details class="simple-setting-colors">
                        <summary>색상 직접 설정</summary>
                        <div class="simple-setting-row">
                            <label class="simple-setting-color-label" for="sp-use-accent">
                                <input id="sp-use-accent" type="checkbox">
                                <span>선택한 카드</span>
                            </label>
                            <input id="sp-accent-color" type="color" aria-label="선택한 카드 색상">
                        </div>
                        <div class="simple-setting-row">
                            <label class="simple-setting-color-label" for="sp-use-card">
                                <input id="sp-use-card" type="checkbox">
                                <span>일반 카드</span>
                            </label>
                            <input id="sp-card-color" type="color" aria-label="일반 카드 색상">
                        </div>
                    </details>
                </fieldset>
            </div>
        </div>
    </div>`;

    $('#extensions_settings2').append(html);

    const $enabled = $('#sp-enabled');
    const $controls = $('#sp-controls');
    const $bar = $('#sp-show-current-bar');
    const $theme = $('#sp-theme');
    const $hideTitles = $('#sp-hide-titles');
    const $useAccent = $('#sp-use-accent');
    const $accent = $('#sp-accent-color');
    const $useCard = $('#sp-use-card');
    const $card = $('#sp-card-color');

    $enabled.prop('checked', settings.enabled);
    $controls.prop('disabled', !settings.enabled);
    $bar.prop('checked', settings.showCurrentBar);
    $theme.val(settings.theme);
    $hideTitles.prop('checked', settings.hidePersonaTitles);
    $useAccent.prop('checked', settings.useCustomAccent);
    $accent.val(settings.accentColor);
    $accent.prop('disabled', !settings.useCustomAccent);
    $useCard.prop('checked', settings.useCustomCardColor);
    $card.val(settings.cardColor);
    $card.prop('disabled', !settings.useCustomCardColor);

    $enabled.on('change', function () {
        settings.enabled = $(this).prop('checked');
        $controls.prop('disabled', !settings.enabled);
        saveSettingsDebounced();
        applyEnabledState();
    });
    $bar.on('change', function () {
        settings.showCurrentBar = $(this).prop('checked');
        saveSettingsDebounced();
        syncCurrentBar();
    });
    $hideTitles.on('change', function () {
        settings.hidePersonaTitles = $(this).prop('checked');
        saveSettingsDebounced();
        applyTheme();
    });
    $theme.on('change', function () {
        settings.theme = $(this).val();
        saveSettingsDebounced();
        applyTheme();
    });
    $useAccent.on('change', function () {
        settings.useCustomAccent = $(this).prop('checked');
        $accent.prop('disabled', !settings.useCustomAccent);
        saveSettingsDebounced();
        applyTheme();
    });
    $accent.on('input', function () {
        settings.accentColor = $(this).val();
        saveSettingsDebounced();
        applyTheme();
    });
    $useCard.on('change', function () {
        settings.useCustomCardColor = $(this).prop('checked');
        $card.prop('disabled', !settings.useCustomCardColor);
        saveSettingsDebounced();
        applyTheme();
    });
    $card.on('input', function () {
        settings.cardColor = $(this).val();
        saveSettingsDebounced();
        applyTheme();
    });

    const $cardMin = $('#sp-card-min');
    const $cardMinValue = $('#sp-card-min-value');
    $cardMin.val(settings.cardMin);
    $cardMinValue.text(settings.cardMin + ' px');
    $cardMin.on('input', function () {
        settings.cardMin = parseInt($(this).val(), 10);
        $cardMinValue.text(settings.cardMin + ' px');
        saveSettingsDebounced();
        applyTheme();
    });
}

export async function init() {
    // Guard against double-init: the manifest `activate` hook and the
    // jQuery bootstrap below can both fire depending on ST version.
    if (window.__simplePersonaInit) return;
    window.__simplePersonaInit = true;

    getSettings();
    await addSettingsPanel();

    // The persona drawer may not be in the DOM until first opened, so
    // apply lazily and also when the drawer button is clicked.
    applyEnabledState();
    observeBlock();

    $(document).on('click', '#persona-management-button .drawer-toggle', () => {
        // Give ST a tick to render the list, then style it.
        setTimeout(applyEnabledState, 50);
    });
}

// Some ST versions call the manifest hook, some just import the module.
// init() is self-guarding, so calling it from both paths is safe.
jQuery(async () => {
    try {
        await init();
    } catch (e) {
        console.error('[Simple Persona] init failed:', e);
    }
});

