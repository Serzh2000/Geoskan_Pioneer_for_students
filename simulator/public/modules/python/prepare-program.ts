import { ensurePyodide } from './pyodide-loader.js';

// Inspect the syntax tree without importing or executing the student's program.
function programImports(pyodide: { runPython(source: string): unknown }, code: string): Set<string> {
    const result = pyodide.runPython(`
import ast as _sim_ast, json as _sim_json
def _sim_program_imports(source):
    names = set()
    for node in _sim_ast.walk(_sim_ast.parse(source)):
        if isinstance(node, _sim_ast.Import):
            names.update(item.name.split('.')[0] for item in node.names)
        elif isinstance(node, _sim_ast.ImportFrom) and node.module and not node.level:
            names.add(node.module.split('.')[0])
            if node.module == 'pioneer_sdk' and any(item.name in ('Camera', '*') for item in node.names):
                names.add('numpy')
        elif isinstance(node, _sim_ast.Attribute) and node.attr in ('Camera', 'get_cv_frame'):
            names.add('numpy')
        elif (isinstance(node, _sim_ast.Call) and isinstance(node.func, _sim_ast.Name)
              and node.func.id == 'getattr' and len(node.args) >= 2
              and isinstance(node.args[1], _sim_ast.Constant)
              and node.args[1].value in ('Camera', 'get_cv_frame')):
            names.add('numpy')
    return _sim_json.dumps(sorted(names))
_sim_program_imports(${JSON.stringify(code)})
`);
    return new Set(JSON.parse(String(result)) as string[]);
}

/** Both the example picker and Run wait for the same locally distributed libraries. */
export async function prepareBrowserPythonProgram(code: string): Promise<void> {
    const pyodide = await ensurePyodide();
    const imports = programImports(pyodide, code);
    const packages = [];
    if (['numpy', 'cv2', 'pioneer_rknn', 'mediapipe', 'pioneer_mediapipe'].some(name => imports.has(name))) packages.push('numpy');
    if (imports.has('cv2') && !imports.has('matplotlib')) packages.push('pillow');
    if (imports.has('matplotlib')) packages.push('matplotlib');
    if (imports.has('yaml')) packages.push('pyyaml');
    const isLoaded = (name: string) => Object.keys(pyodide.loadedPackages).some(loaded => loaded.toLowerCase() === name);
    const pending = packages.filter(name => !isLoaded(name));
    if (pending.length) {
        try {
            await pyodide.loadPackage(pending);
            const missing = pending.filter(name => !isLoaded(name));
            if (missing.length) throw new Error(missing.join(', '));
        } catch (cause) {
            throw new Error(`Не удалось загрузить библиотеки примера (${pending.join(', ')}). Повторите попытку.`, { cause });
        }
    }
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
