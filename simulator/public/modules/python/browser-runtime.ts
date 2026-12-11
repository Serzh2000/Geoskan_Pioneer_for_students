import { drones } from '../core/state.js';
import { markLearningRunStarted } from '../core/learning-journal.js';
import { log } from '../shared/logging/logger.js';
import { createScriptFailureError } from '../app/script-execution-notice.js';
import { failScriptRun } from '../core/script-failure.js';
import { finishScriptRun } from '../core/script-runs.js';
import {
    cancelledRuns,
    cleanupPythonRuntimeState,
    lastManualSpeedUpdateMs,
    resetPythonDroneBindings
} from './runtime-shared.js';
import { ensurePyodide } from './pyodide-loader.js';
import { prepareBrowserPythonProgram } from './prepare-program.js';
import { envGroup } from '../environment/index.js';
import { ensureTrainingPedestrians } from '../world/training-pedestrian.js';
import { checkPythonSdkForDrone } from './sdk-compatibility.js';
export { checkPythonSdkForDrone } from './sdk-compatibility.js';

// Программа с rclpy: раннер доучивает spin / call / Rate.sleep ждать (см. __SimAsyncify ниже).
const ROS2_SOURCE = /^[ \t]*(?:from|import)[ \t]+rclpy\b/m;

type ActivePythonRun = {
    token: symbol;
    promise: Promise<any>;
    cancel: () => void;
};

const activeRuns: Record<string, ActivePythonRun> = {};

function clearActivePythonRun(droneId: string, token?: symbol): void {
    const activeRun = activeRuns[droneId];
    if (!activeRun) return;
    if (token && activeRun.token !== token) return;
    delete activeRuns[droneId];
}

async function validatePythonSyntax(pyodide: any, code: string): Promise<void> {
    const payloadJson = pyodide.runPython(`
import json
source = ${JSON.stringify(code)}
try:
    compile(source, "<user-script>", "exec")
    __sim_validation_result = json.dumps({"ok": True})
except SyntaxError as e:
    __sim_validation_result = json.dumps({
        "ok": False,
        "message": e.msg or "invalid syntax",
        "line": e.lineno,
        "column": e.offset,
        "details": (e.text or "").strip()
    })
__sim_validation_result
`);
    const payload = JSON.parse(String(payloadJson));
    if (payload?.ok) return;

    throw createScriptFailureError('syntax', payload?.message || 'invalid syntax', {
        line: typeof payload?.line === 'number' ? payload.line : null,
        column: typeof payload?.column === 'number' ? payload.column : null,
        details: payload?.details || null
    });
}

export function hasActiveBrowserPythonRun(droneId: string): boolean {
    return Boolean(activeRuns[droneId]);
}

export function cancelBrowserPythonRun(droneId: string): void {
    if (cancelledRuns[droneId]) return;
    cancelledRuns[droneId] = true;
    activeRuns[droneId]?.cancel();
}

export function disposeBrowserPythonRunState(droneId: string): void {
    clearActivePythonRun(droneId);
    cleanupPythonRuntimeState(droneId);
}

let runSerial = 0;

export async function runBrowserPythonScript(droneId: string, code: string, isCurrent: () => boolean): Promise<boolean> {
    const pyodide = await ensurePyodide();
    if (!isCurrent()) return false;
    const previous = activeRuns[droneId];
    if (previous) {
        cancelBrowserPythonRun(droneId);
        await previous.promise.catch(() => {});
        if (!isCurrent()) return false;
    }

    cancelledRuns[droneId] = false;
    lastManualSpeedUpdateMs[droneId] = 0;
    resetPythonDroneBindings(droneId);

    (window as any).SIM_DRONE_ID = droneId;

    const normalizedUserCode = (code || '').replace(/\r\n/g, '\n');
    await validatePythonSyntax(pyodide, normalizedUserCode);
    if (!isCurrent()) return false;
    checkPythonSdkForDrone(droneId, normalizedUserCode);

    await prepareBrowserPythonProgram(normalizedUserCode);
    if (!isCurrent()) return false;
    // A warm Python runtime can be ready before the example's GLBs. The
    // very first camera frame must include every subject used for grading.
    if (/\bpioneer_rknn\b/.test(normalizedUserCode)) {
        await ensureTrainingPedestrians(envGroup);
        if (!isCurrent()) return false;
    }

    // Имена с номером запуска: глобальные переменные Pyodide общие, а программы нескольких дронов идут одновременно.
    const tasksName = `__sim_tasks_${++runSerial}`;
    const mainTaskName = `__sim_main_task_${runSerial}`;
    const usesRos2 = ROS2_SOURCE.test(normalizedUserCode);
    const wrapped = `
import ast, asyncio, builtins, inspect, js, sys

# Дрон этой программы: до первого ожидания (там создаются Pioneer() и PioneerSwarmUnit()) идёт тот же участок кода,
# поэтому программа другого дрона, запущенная следом, не подменит идентификатор.
js.SIM_DRONE_ID = ${JSON.stringify(droneId)}

if not hasattr(builtins, "__sim_base_print"):
    builtins.__sim_base_print = builtins.print
if not hasattr(builtins, "__sim_base_input"):
    builtins.__sim_base_input = builtins.input

def __sim_print(*args, **kwargs):
    sep = kwargs.get("sep", " ")
    end = kwargs.get("end", "\\n")
    text = sep.join(str(arg) for arg in args)
    if end and end != "\\n":
        text += end.rstrip("\\n")
    # Печать идёт на дрон своей программы (а не на тот, что запущен последним): так рядом работают программы нескольких дронов.
    __sim_frame = sys._getframe(1)
    __sim_owner = None
    while __sim_frame is not None and not __sim_owner:
        __sim_owner = __sim_frame.f_globals.get("__sim_drone_id")
        __sim_frame = __sim_frame.f_back
    js.pioneer_print(__sim_owner or js.SIM_DRONE_ID, text)
    return builtins.__sim_base_print(*args, **kwargs)

def __sim_input(prompt=""):
    return js.pioneer_input(prompt)

builtins.print = __sim_print
builtins.input = __sim_input
# Свой список фоновых задач: когда рядом работают программы нескольких дронов, конец одной не должен гасить задачи другой.
${tasksName} = []
builtins.__sim_bg_tasks = ${tasksName}

async def __sim_await(value):
    # arm/takeoff/land/get_cv_frame: у pioneer_sdk2 они ждут события автопилота
    # или следующего кадра (корутина), у pioneer_sdk возвращают результат сразу.
    if inspect.isawaitable(value):
        return await value
    return value

__sim_source = ${JSON.stringify(normalizedUserCode)}
__sim_ros = ${usesRos2 ? 'True' : 'False'}

class __SimAsyncify(ast.NodeTransformer):
    def __init__(self):
        self.user_functions = set()
        self.user_methods = set()
        # Функции без ожиданий внутри остаются обычными: их зовут из lambda и генераторов списков
        # (там await недопустим), например вспомогательные функции блоков Bricks.
        self.sync_functions = set()
        self.generators = set()
        # from time import sleep: sleep(1) без префикса time.
        self.sleep_names = set()
        self.awaitable_attrs = {"start", "join", "wait", "stop"}
        # get_telemetry_from_unit (pioneer_swarm) ждёт телеметрию соседа в симулируемом времени.
        self.maybe_awaitable_attrs = {"arm", "takeoff", "land", "get_cv_frame", "get_telemetry_from_unit"}
        if globals().get("__sim_ros"):
            # rclpy: spin*, ожидание сервиса, синхронный call, Rate.sleep и Clock.sleep_for ждут время симуляции.
            self.maybe_awaitable_attrs |= {"spin", "spin_once", "spin_some", "spin_until_future_complete", "wait_for_service", "call", "sleep", "sleep_for"}

    def collect(self, tree):
        functions = {}
        self.generators = {node for node in ast.walk(tree)
                           if isinstance(node, ast.FunctionDef) and self.is_generator(node)}
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                functions[node.name] = node
            elif isinstance(node, ast.ClassDef):
                for part in node.body:
                    if isinstance(part, (ast.FunctionDef, ast.AsyncFunctionDef)) and part.name != "__init__" and part not in self.generators:
                        self.user_methods.add(part.name)
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module == "time":
                for alias in node.names:
                    if alias.name == "sleep":
                        self.sleep_names.add(alias.asname or alias.name)
        awaiting = set(name for name, node in functions.items() if isinstance(node, ast.AsyncFunctionDef))
        changed = True
        while changed:
            changed = False
            for name, node in functions.items():
                if name not in awaiting and node not in self.generators and self.needs_async(node, awaiting):
                    awaiting.add(name)
                    changed = True
        self.sync_functions = {node for name, node in functions.items() if name not in awaiting}
        self.user_functions = awaiting

    def is_generator(self, function):
        remaining = list(function.body)
        while remaining:
            node = remaining.pop()
            if isinstance(node, (ast.Yield, ast.YieldFrom)):
                return True
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
                remaining.extend(ast.iter_child_nodes(node))
        return False

    def is_str_receiver(self, node):
        return isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Constant)

    def needs_async(self, function, awaiting):
        for node in ast.walk(function):
            if isinstance(node, ast.While):
                return True
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            if isinstance(func, ast.Name) and (func.id in self.sleep_names or func.id in awaiting):
                return True
            if isinstance(func, ast.Attribute) and not self.is_str_receiver(node):
                if isinstance(func.value, ast.Name) and func.value.id == "time" and func.attr == "sleep":
                    return True
                if func.attr in self.user_methods or func.attr in self.awaitable_attrs or func.attr in self.maybe_awaitable_attrs:
                    return True
        return False

    def visit_FunctionDef(self, node):
        # Blockly uses generators to iterate floating-point ranges. Inserting
        # an await would turn them into async iterators and break a normal for.
        # needs_async уже проверил всё тело, включая вложенные функции.
        # Обход превратил бы ключ max(poses, key=_area) из Bricks в корутину.
        if node in self.generators or node in self.sync_functions:
            return node
        node = self.generic_visit(node)
        if node.name == "__init__":
            return node
        return ast.AsyncFunctionDef(
            name=node.name,
            args=node.args,
            body=node.body,
            decorator_list=node.decorator_list,
            returns=node.returns,
            type_comment=node.type_comment,
            type_params=getattr(node, "type_params", [])
        )

    def visit_While(self, node):
        node = self.generic_visit(node)
        node.body.insert(0, ast.Expr(
            value=ast.Await(
                value=ast.Call(
                    func=ast.Attribute(value=ast.Name(id="asyncio", ctx=ast.Load()), attr="sleep", ctx=ast.Load()),
                    args=[ast.Constant(value=0.001)],
                    keywords=[]
                )
            )
        ))
        return node

    def visit_Call(self, node):
        if (
            isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == "time"
            and node.func.attr == "sleep"
        ):
            awaited_sleep = ast.Call(
                func=ast.Attribute(value=ast.Name(id="asyncio", ctx=ast.Load()), attr="sleep", ctx=ast.Load()),
                args=[self.visit(arg) for arg in node.args],
                keywords=[ast.keyword(arg=kw.arg, value=self.visit(kw.value)) for kw in node.keywords]
            )
            return ast.Await(value=awaited_sleep)

        if isinstance(node.func, ast.Name) and node.func.id in self.sleep_names:
            return ast.Await(value=ast.Call(
                func=ast.Attribute(value=ast.Name(id="asyncio", ctx=ast.Load()), attr="sleep", ctx=ast.Load()),
                args=[self.visit(arg) for arg in node.args],
                keywords=[ast.keyword(arg=kw.arg, value=self.visit(kw.value)) for kw in node.keywords]
            ))

        node = self.generic_visit(node)
        should_await = False
        if isinstance(node.func, ast.Name) and node.func.id in self.user_functions:
            should_await = True
        elif isinstance(node.func, ast.Attribute) and node.func.attr in self.user_methods:
            should_await = True

        if should_await:
            return ast.Await(value=node)
        # Метод библиотеки может быть и корутиной (Thread.join у SDK), и обычной функцией (str.join):
        # решает __sim_await на месте. Имя с двумя подчёркиваниями на конце: внутри класса
        # (метод ученика) обычное __имя компилятор исказил бы.
        if (
            isinstance(node.func, ast.Attribute)
            and not self.is_str_receiver(node)
            and (node.func.attr in self.awaitable_attrs or node.func.attr in self.maybe_awaitable_attrs)
        ):
            return ast.Await(value=ast.Call(func=ast.Name(id="__sim_await__", ctx=ast.Load()), args=[node], keywords=[]))
        return node

class __SimDropAnnotations(ast.NodeTransformer):
    # \`x: int = 1\` на верхнем уровне нельзя совмещать с \`global x\`: это обычное присваивание.
    # Вложенные функции, классы и lambda не трогаем: у них своя область видимости.
    def visit_FunctionDef(self, node):
        return node

    visit_AsyncFunctionDef = visit_FunctionDef
    visit_ClassDef = visit_FunctionDef
    visit_Lambda = visit_FunctionDef

    def visit_AnnAssign(self, node):
        if not isinstance(node.target, ast.Name):
            return node
        if node.value is None:
            return ast.copy_location(ast.Pass(), node)
        return ast.copy_location(ast.Assign(targets=[node.target], value=node.value), node)

def __sim_load(code_text):
    # Программа выполняется как обычный скрипт: её переменные верхнего уровня - глобальные переменные
    # собственного словаря (так их видит и меняет \`global x\` в функциях и обработчиках событий).
    # Тело программы лежит в корутине __user_main только ради await; все имена, которые оно связывает,
    # объявлены в ней global, поэтому локальных переменных у __user_main нет.
    import symtable
    tree = ast.parse(code_text, "<user-script>", "exec")
    top_names = sorted(
        sym.get_name() for sym in symtable.symtable(code_text, "<user-script>", "exec").get_symbols()
        if sym.is_local() and not sym.get_name().startswith("__sim_")
    )
    tree = __SimDropAnnotations().visit(tree)
    transformer = __SimAsyncify()
    transformer.collect(tree)
    body = transformer.visit(tree).body
    if top_names:
        body.insert(0, ast.Global(names=top_names))
    module = ast.Module(
        body=[
            ast.AsyncFunctionDef(
                name="__user_main",
                args=ast.arguments(posonlyargs=[], args=[], kwonlyargs=[], kw_defaults=[], defaults=[]),
                body=body if body else [ast.Pass()],
                decorator_list=[]
            )
        ],
        type_ignores=[]
    )
    ast.fix_missing_locations(module)
    # __sim_drone_id: дрон этой программы; по нему pioneer_swarm привязывает юнит, даже если позже стартовала программа другого дрона.
    user_globals = {"__name__": "__main__", "__builtins__": builtins, "asyncio": asyncio, "__sim_await": __sim_await, "__sim_await__": __sim_await,
                    "__sim_drone_id": str(getattr(__import__("sys").modules.get("js"), "SIM_DRONE_ID", ""))}
    exec(compile(module, "<user-script>", "exec"), user_globals)
    return user_globals["__user_main"]

__user_main = __sim_load(__sim_source)
# Счётчик работающих программ: печать и input возвращаются на место, когда кончилась последняя, а не первая из них.
builtins.__sim_runs = getattr(builtins, "__sim_runs", 0) + 1

try:
    if not js.py_is_cancelled(${JSON.stringify(droneId)}):
        ${mainTaskName} = asyncio.current_task()
        await __user_main()
except asyncio.CancelledError:
    if not js.py_is_cancelled(${JSON.stringify(droneId)}):
        raise
except Exception as e:
    if str(e).find('PYTHON_CANCELLED') >= 0:
        pass
    else:
        raise
finally:
    globals().pop("${mainTaskName}", None)
    # Фоновые задачи библиотек (поток событий pioneer_sdk2) живут, пока живёт программа.
    for __sim_task in ${tasksName}:
        __sim_task.cancel()
    if builtins.__sim_bg_tasks is ${tasksName}:
        builtins.__sim_bg_tasks = []
    del ${tasksName}
    if ${usesRos2 ? 'True' : 'False'}:
        # Узлы ученика исчезают вместе с программой; ros_pioneer_node остаётся.
        import sys as __sim_sys
        __sim_rclpy = __sim_sys.modules.get("rclpy")
        if __sim_rclpy is not None:
            __sim_rclpy._sim_cleanup()
    # Объекты PioneerSwarmUnit этой программы закрываются; swarm-server дрона остаётся в сети.
    import sys as __sim_sys_swarm
    __sim_swarm = __sim_sys_swarm.modules.get("pioneer_swarm")
    if __sim_swarm is not None:
        __sim_swarm._sim_cleanup(${JSON.stringify(droneId)})
    builtins.__sim_runs = max(0, builtins.__sim_runs - 1)
    if builtins.__sim_runs == 0:
        builtins.print = builtins.__sim_base_print
        builtins.input = builtins.__sim_base_input
`;

    markLearningRunStarted(droneId, drones[droneId].current_time);
    const promise = pyodide.runPythonAsync(wrapped);
    const token = Symbol(`python-run:${droneId}`);
    activeRuns[droneId] = {
        token,
        promise,
        cancel: () => { pyodide.runPython(`if globals().get("${mainTaskName}") is not None: ${mainTaskName}.cancel()`); }
    };

    promise.then(() => {
        if (activeRuns[droneId]?.token === token && isCurrent()) {
            finishScriptRun(drones[droneId], 'python', 'ЗАВЕРШЕН');
        }
        clearActivePythonRun(droneId, token);
    }).catch((e: any) => {
        const msg = e instanceof Error ? e.message : String(e);
        log(`Python run error (${droneId}): ${msg}`, 'info');
        if (msg.includes('PYTHON_CANCELLED')) {
            if (activeRuns[droneId]?.token === token && isCurrent()) {
                finishScriptRun(drones[droneId], 'python', 'ОСТАНОВЛЕН');
            }
            clearActivePythonRun(droneId, token);
            return;
        }
        const failureError = createScriptFailureError('runtime', msg);
        if (activeRuns[droneId]?.token === token && isCurrent()) {
            failScriptRun(drones[droneId], 'python', failureError);
        }
        clearActivePythonRun(droneId, token);
    });
    return true;
}
