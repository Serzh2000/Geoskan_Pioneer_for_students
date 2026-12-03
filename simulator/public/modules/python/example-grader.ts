import graderSource from '../../../examples-python/exercises/grader.py?raw';

type PythonRuntime = { runPython(source: string): unknown };

const installed = new WeakSet<PythonRuntime>();

export function ensureExampleGrader(pyodide: PythonRuntime): void {
    if (installed.has(pyodide)) return;
    pyodide.runPython(`
import sys as _grader_sys
import types as _grader_types
_flight_grader = _grader_types.ModuleType("grader")
exec(compile(${JSON.stringify(graderSource)}, "grader.py", "exec"), _flight_grader.__dict__)
_grader_sys.modules["grader"] = _flight_grader
del _flight_grader, _grader_types, _grader_sys
`);
    installed.add(pyodide);
}
