from pioneer_sdk2 import Camera, CameraType, ImageViewer, Pioneer, RecorderControl
import time

try:
    from js import pioneer_cv_imshow_pixels as _simulator_preview
except ImportError:
    _simulator_preview = None

PHOTO_POINTS = [(1, 0), (1, 1), (0, 1)]       # в этих точках делаем фото
HEIGHT = 1.2

drone = Pioneer()
recorder = RecorderControl()
camera = Camera(camera_type=CameraType.MAIN) if _simulator_preview is not None else None
if camera is not None:
    import cv2
    viewer = ImageViewer()
    print("В симуляторе видны снимки точек. RecorderControl отмечает запись в журнале.")

configs = recorder.get_camera_recording_configs(CameraType.MAIN)   # доступные режимы: ширина, высота, fps
print("Режимы записи основной камеры:")
for i, config in enumerate(configs):
    print(f"  [{i}] {config}")
config = configs[0] if configs else None      # None — библиотека выберет первый доступный режим


def visit(x, y):
    drone.go_to_local_point(x=x, y=y, z=HEIGHT, yaw=0, time=0)
    deadline = time.monotonic() + 25.0
    while not drone.point_reached():
        if time.monotonic() >= deadline or drone.get_fly_state().name != "IN_SKY":
            raise RuntimeError(f"Не достигли точки ({x}, {y})")
        time.sleep(0.1)


recording = False
try:
    recorder.start_recording(CameraType.MAIN, config)   # запись идёт параллельно с полётом
    recording = True
    if not drone.arm():
        raise RuntimeError("Моторы не запустились")
    if not drone.takeoff():
        drone.disarm()
        raise RuntimeError("Взлёт отклонён")

    for n, (x, y) in enumerate(PHOTO_POINTS, start=1):
        visit(x, y)
        time.sleep(1)                         # гасим раскачку перед снимком
        name = f"point_{n}_{time.strftime('%H%M%S')}.jpg"
        recorder.take_photo(name, CameraType.MAIN, config)
        if camera is not None:
            try:
                frame = camera.get_cv_frame(timeout=3.0)
            except TimeoutError:
                print("Камера не дала кадр в точке", n)
                continue
            cv2.putText(frame, f"Точка {n}", (12, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 255, 255), 2)
            viewer.imshow("recorder", frame)
            if not cv2.imwrite(f"/mnt/media/photos/{name}", frame):
                print("Не удалось сохранить снимок", name)
                continue
        print("Фото:", name)

    visit(0, 0)
    drone.land()
finally:
    if recording:
        recorder.stop_recording(CameraType.MAIN)   # видео попадёт в /mnt/media/videos/
    if drone.get_fly_state().name == "IN_SKY":
        drone.land()
    if camera is not None:
        camera.stop()
    drone.close_connection()
