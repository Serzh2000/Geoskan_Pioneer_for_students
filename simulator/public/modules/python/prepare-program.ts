import { ensurePyodide } from './pyodide-loader.js';

type PythonRuntime = {
    runPython(source: string): unknown;
    loadedPackages: Record<string, unknown>;
    loadPackage(names: string[]): Promise<unknown>;
};
const packageRequests = new Map<string, Promise<void>>();

// Inspect the syntax tree without importing or executing the student's program.
function programImports(pyodide: PythonRuntime, code: string): Set<string> {
    const result = pyodide.runPython(`
import ast as _sim_ast, json as _sim_json
def _sim_program_imports(source):
    names = set()
    image_io = {'imread', 'imwrite', 'imdecode'}
    dynamic = {'getattr', 'vars', 'exec', 'eval', 'attrgetter', 'methodcaller', '__dict__', '__getattribute__'}
    needs_image_io = False
    for node in _sim_ast.walk(_sim_ast.parse(source)):
        if isinstance(node, _sim_ast.Import):
            names.update(item.name.split('.')[0] for item in node.names)
        elif isinstance(node, _sim_ast.ImportFrom) and node.module and not node.level:
            names.add(node.module.split('.')[0])
            if node.module == 'pioneer_sdk' and any(item.name in ('Camera', '*') for item in node.names):
                names.add('numpy')
            if node.module == 'cv2' and any(item.name in image_io or item.name == '*' for item in node.names):
                needs_image_io = True
            if node.module in ('builtins', 'operator') and any(item.name in dynamic for item in node.names):
                needs_image_io = True
        elif isinstance(node, _sim_ast.Attribute):
            if node.attr in ('Camera', 'get_cv_frame'):
                names.add('numpy')
            if node.attr in image_io or node.attr in dynamic:
                needs_image_io = True
        elif isinstance(node, _sim_ast.Name) and node.id in dynamic:
            needs_image_io = True
        elif (isinstance(node, _sim_ast.Call) and isinstance(node.func, _sim_ast.Name)
              and node.func.id == 'getattr' and len(node.args) >= 2
              and isinstance(node.args[1], _sim_ast.Constant)
              and node.args[1].value in ('Camera', 'get_cv_frame')):
            names.add('numpy')
    if needs_image_io and 'cv2' in names:
        names.add('PIL')
    return _sim_json.dumps(sorted(names))
_sim_program_imports(${JSON.stringify(code)})
`);
    return new Set(JSON.parse(String(result)) as string[]);
}

// A lesson preload, an example and a Run can all need the same wheel concurrently.
async function ensurePackages(pyodide: PythonRuntime, packages: string[]) {
    const isLoaded = (name: string) => Object.keys(pyodide.loadedPackages).some(loaded => loaded.toLowerCase() === name);
    const missing = packages.filter(name => !packageRequests.has(name) && !isLoaded(name));
    if (missing.length) {
        const request = pyodide.loadPackage(missing).then(() => {
            const absent = missing.filter(name => !isLoaded(name));
            if (absent.length) throw new Error(absent.join(', '));
        }).catch(cause => {
            throw new Error(`Не удалось загрузить библиотеки примера (${missing.join(', ')}). Повторите попытку.`, { cause });
        }).finally(() => {
            for (const name of missing) packageRequests.delete(name);
        });
        for (const name of missing) packageRequests.set(name, request);
    }
    await Promise.all(packages.map(name => packageRequests.get(name)));
}

/** Both the example picker and Run wait for the same locally distributed libraries. */
export async function prepareBrowserPythonProgram(code: string, warmNumpy = false): Promise<void> {
    const pyodide = await ensurePyodide();
    const imports = programImports(pyodide, code);
    const packages = [];
    if (['numpy', 'cv2', 'pioneer_rknn', 'mediapipe', 'pioneer_mediapipe'].some(name => imports.has(name))) packages.push('numpy');
    if (imports.has('PIL') && !imports.has('matplotlib')) packages.push('pillow');
    if (imports.has('matplotlib')) packages.push('matplotlib');
    if (imports.has('yaml')) packages.push('pyyaml');
    if (packages.length) await ensurePackages(pyodide, packages);
    // The first NumPy import initializes native code. For a camera lesson do this while the student reads it.
    if (warmNumpy && packages.includes('numpy')) pyodide.runPython("__import__('numpy') is not None");
    if (imports.has('matplotlib')) {
        const { ensureMatplotlib } = await import('./matplotlib.js');
        ensureMatplotlib(pyodide);
    }
    if (imports.has('mediapipe') || imports.has('pioneer_mediapipe')) {
        const { ensureMediaPipe } = await import('./mediapipe.js');
        await ensureMediaPipe(pyodide);
    }
    if (imports.has('grader')) {
        const { ensureExampleGrader } = await import('./example-grader.js');
        ensureExampleGrader(pyodide);
    }
}
