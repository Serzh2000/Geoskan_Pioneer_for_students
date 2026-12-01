"""Цикл asyncio для тестов, в котором ожидание таймера продвигает виртуальные часы."""
import asyncio


class _VirtualSelector:
    def __init__(self, real, loop):
        self._real = real
        self._loop = loop

    def select(self, timeout=None):
        # При отсутствии таймера оставляем реальное ожидание ввода в режиме host.
        if timeout is not None and timeout > 0:
            self._loop._vtime += timeout
            timeout = 0
        return self._real.select(timeout)

    def __getattr__(self, name):
        return getattr(self._real, name)


class VirtualLoop(asyncio.SelectorEventLoop):
    def __init__(self):
        super().__init__()
        self._vtime = 0.0
        # asyncio может будить таймер раньше на один тик. При системном тике
        # Windows 15,6 мс таймеры на 5 и 10 мс будят друг друга, пока часы стоят.
        self._clock_resolution = 1e-9
        self._selector = _VirtualSelector(self._selector, self)

    def time(self):
        return self._vtime
