import { droneSdk, type ExamplesSet } from '../core/drone-models.js';
import { currentDroneId, currentScriptLanguage, drones } from '../core/state.js';
import { exportMainBricksProject, getMainBlocklyWorkspace, getEditorValue, isBlocklyEditorEnabled } from '../editor/index.js';
import { openLibraryExample } from '../app/open-library-example.js';

export type ProgramFormat = 'lua' | 'python' | 'blocks' | 'bricks';

export async function currentProgram(): Promise<{ file: File; program: ProgramFormat }> {
    const drone = drones[currentDroneId];
    let content: string;
    let program: ProgramFormat = currentScriptLanguage;
    let name = program === 'lua' ? 'program.lua' : 'program.py';
    if (program === 'python' && droneSdk(drone) === 'pioneer_sdk2') name = drone.model === 'pioneer-mini2' ? 'program-mini2-sdk2.py' : 'program-basic-sdk2.py';
    if (isBlocklyEditorEnabled()) {
        const workspace = getMainBlocklyWorkspace();
        if (!workspace?.getAllBlocks(false).length) throw new Error('В редакторе пока нет блоков.');
        if (drone?.model === 'pioneer-mini2') {
            const project = exportMainBricksProject('program');
            if (!project) throw new Error('Не удалось прочитать проект Bricks.');
            content = project.xml;
            name = project.fileName;
            program = 'bricks';
        } else {
            const { serialization } = await import('blockly');
            content = JSON.stringify(serialization.workspaces.save(workspace));
            name = 'program-' + currentScriptLanguage + '.json';
            program = 'blocks';
        }
    } else content = getEditorValue();
    if (!content.trim()) throw new Error('В редакторе пока нет программы.');
    return { file: new File([content], name, { type: 'text/plain' }), program };
}

export async function openMessageProgram(name: string, format: ProgramFormat, content: string, signal: AbortSignal): Promise<boolean> {
    if (drones[currentDroneId]?.running) throw new Error('Остановите программу перед открытием вложения.');
    const sdk2 = format === 'python' && (name.endsWith('-sdk2.py') || /^\s*(?:from|import)\s+(?:pioneer_sdk2|pioneer_rknn|rclpy)\b/m.test(content));
    const mini = format === 'bricks' || (sdk2 && name !== 'program-basic-sdk2.py');
    const set: ExamplesSet = format === 'bricks' ? 'blocks-bricks' : sdk2 ? 'python-sdk2' : format;
    const blocksTarget = name === 'program-python.json' ? 'python' : name === 'program-lua.json' ? 'lua' : undefined;
    if (!window.confirm('Заменить содержимое текущего редактора этой программой?')) return false;
    await openLibraryExample(name, set, mini ? 'pioneer-mini2' : 'pioneer-basic', signal, { content, blocksTarget });
    return true;
}
