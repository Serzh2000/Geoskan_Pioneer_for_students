import { browserDeclinesMetrics, setGuestDiagnosticsActive } from './modules/learning/guest-diagnostics.js';

// The public lesson has no editor or cabinet bundle. Check the same account and privacy settings before recording it.
async function openLesson() {
    if (browserDeclinesMetrics()) { setGuestDiagnosticsActive(false); return; }
    const response = await fetch('/api/auth/me', { credentials: 'same-origin', referrerPolicy: 'no-referrer' });
    if (!response.ok) return;
    const session = await response.json();
    if (session.user !== null) { setGuestDiagnosticsActive(false); return; }
    const { course, track, quest } = document.documentElement.dataset;
    setGuestDiagnosticsActive(true, { entryPath: course ? '/uroki/' + course + '/' + (quest ? quest + '/' : '') : '/uroki/',
        detail: quest ? 'lesson' : course ? 'course' : 'lessons', track, questId: quest });
}

void openLesson().catch(() => { /* The lesson remains readable while offline. */ });
