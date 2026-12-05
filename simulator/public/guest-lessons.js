import { browserDeclinesMetrics, setDiagnosticsIdentity, stopDiagnostics } from './modules/learning/guest-diagnostics.js';
import { accountRevision } from './modules/learning/guest-navigation.js';

// The public lesson has no editor or cabinet bundle. Check the same account and privacy settings before recording it.
async function openLesson() {
    if (browserDeclinesMetrics()) { stopDiagnostics(); return; }
    const revision = accountRevision();
    const response = await fetch('/api/auth/me', { credentials: 'same-origin', referrerPolicy: 'no-referrer' });
    if (!response.ok) return;
    const session = await response.json();
    if (session.user === undefined || revision !== accountRevision()) { stopDiagnostics(); return; }
    const { course, track, quest } = document.documentElement.dataset;
    setDiagnosticsIdentity(session.user, { entryPath: course ? '/uroki/' + course + '/' + (quest ? quest + '/' : '') : '/uroki/',
        detail: quest ? 'lesson' : course ? 'course' : 'lessons', track, questId: quest });
}

void openLesson().catch(() => { /* The lesson remains readable while offline. */ });
