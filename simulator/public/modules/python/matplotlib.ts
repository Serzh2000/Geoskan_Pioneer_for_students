const configuredRuntimes = new WeakSet<object>();

export function ensureMatplotlib(pyodide: { runPython(source: string): unknown }): void {
    if (configuredRuntimes.has(pyodide)) return;
    pyodide.runPython(`
def _sim_configure_matplotlib():
    from functools import wraps
    from js import document
    from matplotlib import pyplot as plt
    from matplotlib._pylab_helpers import Gcf
    from matplotlib_pyodide.wasm_backend import FigureManagerAggWasm
    from pyodide.ffi import create_proxy

    backend = "module://matplotlib_pyodide.wasm_backend"
    plt.switch_backend(backend)
    original_show = plt.show
    original_destroy = FigureManagerAggWasm.destroy
    dialog = None
    figures = None
    displayed = set()

    @wraps(original_destroy)
    def destroy(manager, *args, **kwargs):
        # The backend's destroy() expects a DOM element, even for save-only figures.
        if manager.canvas.get_element("") is not None:
            return original_destroy(manager, *args, **kwargs)

    def close_figures(event):
        if dialog.open:
            return
        for manager in displayed:
            if manager.canvas.get_element("") is not None:
                plt.close(manager.canvas.figure)
        displayed.clear()

    @wraps(original_show)
    def show(*args, **kwargs):
        nonlocal dialog, figures
        if plt.get_backend() != backend:
            return original_show(*args, **kwargs)
        managers = Gcf.get_all_fig_managers()
        if not managers:
            return

        if dialog is None:
            dialog = document.createElement("dialog")
            dialog.id = "sim-matplotlib-dialog"
            dialog.setAttribute("aria-label", "Графики Matplotlib")
            dialog.style.maxWidth = "calc(100vw - 32px)"
            dialog.style.maxHeight = "calc(100dvh - 32px)"
            dialog.style.overflow = "auto"
            controls = document.createElement("form")
            controls.method = "dialog"
            close = document.createElement("button")
            close.textContent = "Закрыть графики"
            controls.append(close)
            figures = document.createElement("div")
            dialog.append(controls, figures)
            dialog.addEventListener("close", create_proxy(close_figures))
            document.body.append(dialog)

        had_target = hasattr(document, "pyodideMplTarget")
        previous_target = getattr(document, "pyodideMplTarget", None)
        document.pyodideMplTarget = figures
        try:
            # Pyodide's backend show() only draws the active figure.
            for manager in managers:
                manager.show()
                displayed.add(manager)
        finally:
            if had_target:
                document.pyodideMplTarget = previous_target
            else:
                del document.pyodideMplTarget
            if displayed and not dialog.open:
                dialog.showModal()

    FigureManagerAggWasm.destroy = destroy
    plt.show = show

_sim_configure_matplotlib()
del _sim_configure_matplotlib
`);
    configuredRuntimes.add(pyodide);
}
