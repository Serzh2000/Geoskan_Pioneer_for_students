import { spawnSync } from 'node:child_process';
import { findPython } from './helpers/python-sdk-harness.js';

const python = findPython();
const withPython = python ? test : test.skip;

function runPython(source: string) {
    const result = spawnSync(python!, ['-X', 'utf8', '-c', source], { encoding: 'utf8' });
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    return result.stdout.trim();
}

withPython('published Python examples use known standard, simulator, or bundled package imports', () => {
    const output = runPython(`
import ast
from pathlib import Path
import sys

bundled = {"numpy", "matplotlib", "yaml"}
simulated = {"js", "pioneer_sdk", "pioneer_sdk2", "pioneer_swarm", "grader", "cv2", "pioneer_rknn", "mediapipe", "pioneer_mediapipe",
             "rclpy", "gs_interfaces", "geometry_msgs", "sensor_msgs", "std_msgs", "std_srvs", "builtin_interfaces"}
for file in sorted(Path(".").glob("examples-python*/**/*.py")):
    tree = ast.parse(file.read_text(encoding="utf-8-sig"), filename=str(file))
    for node in ast.walk(tree):
        names = [name.name for name in node.names] if isinstance(node, ast.Import) else []
        if isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            names.append(node.module)
        allowed = sys.stdlib_module_names | bundled | simulated
        for name in names:
            if name.split(".")[0] not in allowed:
                print(f"{file}:{node.lineno}: {name}")
`);
    expect(output).toBe('');
});

withPython('the bundled grader works without a worker thread and checks the reported position', () => {
    const output = runPython(`
import importlib.util
import sys
spec = importlib.util.spec_from_file_location("grader", "examples-python/exercises/grader.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
sys.platform = "emscripten"

class Fixture:
    def get_local_position_lps(self):
        return (0, 0, 1)

grader = module.FlightGrader(Fixture())
grader.start_mission()
grader.set_target(0, 0, 1)
grader.check_checkpoint("good")
grader.set_target(2, 0, 1)
grader.check_checkpoint("wrong")
grader.finish_mission()
assert [item["status"] for item in grader.log] == ["PASSED", "FAILED"]
assert len(grader.trajectory) == 3
`);
    expect(output).toContain('ОБНАРУЖЕНЫ ОШИБКИ');
});
