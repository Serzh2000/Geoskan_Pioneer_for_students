import { accountRequest, type AccountUser } from './account.js';
import { button, el } from './message-form.js';
import type { ProgramFormat } from './message-program.js';

export type Attachment = { id: string; name: string; program?: ProgramFormat };

export function createMessageActions(base: string, host: { eligible(): AccountUser | null; signal(): AbortSignal; refresh(): Promise<void>; close(): void; status: HTMLElement }) {
    function action(name: string, method: string, path: string, confirmText?: string) {
        const node = button(name, async () => {
            if (confirmText && !window.confirm(confirmText)) return;
            const signal = host.signal();
            node.disabled = true;
            try {
                await accountRequest(method, path);
                if (!signal.aborted) await host.refresh();
            } catch (error) { if (!signal.aborted) host.status.textContent = error instanceof Error ? error.message : 'Не удалось выполнить действие.'; }
            finally { node.disabled = false; }
        }, 'cab-link');
        return node;
    }
    function attachments(parent: HTMLElement, files: Attachment[]) {
        for (const file of files) {
            const line = el('div', 'inbox-file');
            async function retrieve(open: boolean) {
                const user = host.eligible();
                if (!user) return;
                const signal = host.signal();
                try {
                    const response = await fetch(base + '/files/' + encodeURIComponent(file.id), { headers: { 'X-Pioneer-User': user.id }, cache: 'no-store', signal });
                    if (!response.ok) throw new Error('Вложение недоступно.');
                    const blob = await response.blob();
                    signal.throwIfAborted();
                    if (open && file.program) {
                        const { openMessageProgram } = await import('./message-program.js');
                        const content = await blob.text();
                        signal.throwIfAborted();
                        if (await openMessageProgram(file.name, file.program, content, signal)) {
                            const [{ closeStudentCabinet }, { closeTeacherPanel }] = await Promise.all([import('./student-cabinet.js'), import('./teacher-panel.js')]);
                            signal.throwIfAborted();
                            host.close();
                            closeStudentCabinet();
                            closeTeacherPanel();
                            if (!document.querySelector('#editor-panel.active')) (window as Window & { openPanel?: (id: string) => void }).openPanel?.('editor-panel');
                        }
                    } else {
                        const link = el('a');
                        link.href = URL.createObjectURL(blob);
                        link.download = file.name;
                        link.click();
                        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
                    }
                } catch (error) { if (!signal.aborted) host.status.textContent = error instanceof Error ? error.message : 'Не удалось выполнить действие.'; }
            }
            line.append(button(file.name, () => { void retrieve(false); }, 'cab-link'));
            if (file.program) line.append(button('Открыть в редакторе', () => { void retrieve(true); }));
            parent.append(line);
        }
    }
    return { action, attachments };
}
