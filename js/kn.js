// Loaded first on the Kannada pages (kn/). Translates everything the app shows.
import { makeTranslator, translatePage } from './i18n.js';
import { KN, KN_WORDS } from './i18n-kn.js';

// Short tab names so the seven tabs fit a phone width.
const TABS = { live: 'ಲೈವ್', trips: 'ಪ್ರಯಾಣ', fuel: 'ಇಂಧನ', health: 'ಆರೋಗ್ಯ', ask: 'ಕೇಳಿ', profile: 'ಕಾರು', prefs: 'ಸೆಟ್ಟಿಂಗ್' };
document.querySelectorAll('.tabs a[data-v]').forEach((a) => { if (TABS[a.dataset.v]) a.textContent = TABS[a.dataset.v]; });

document.body.classList.add('lang-kn');
translatePage(makeTranslator(KN, KN_WORDS));
