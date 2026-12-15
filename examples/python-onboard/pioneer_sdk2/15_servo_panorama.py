from pioneer_sdk2 import Camera, ImageViewer, ServoCamera
import cv2
import time

try:
    from js import pioneer_cv_imshow_pixels as _simulator_preview
except ImportError:
    _simulator_preview = None

ANGLES = [30, 10, -10, -30, -50, -80]    # допустимый диапазон сервопривода: -80..30 градусов
THUMB_WIDTH = 320                        # ширина миниатюры в итоговом «контактном листе»

camera = Camera()
servo = ServoCamera()


def fresh_frame(timeout=5.0, skip=5):
    """Возвращает свежий кадр: первые несколько кадров из очереди могут быть «старыми»."""
    frame = None
    for _ in range(skip):
        frame = camera.get_cv_frame(timeout=timeout)
    return frame


shots = []
try:
    for angle in ANGLES:
        if not servo.set_angle(angle):
            print("Сервопривод не принял угол", angle)
            continue
        time.sleep(1.5)                                   # ждём, пока камера повернётся и успокоится
        frame = fresh_frame()
        if frame is None:
            continue
        if not cv2.imwrite(f"tilt_{angle:+03d}.jpg", frame):
            print("Не удалось сохранить снимок под углом", angle)
        h, w = frame.shape[:2]
        thumb = cv2.resize(frame, (THUMB_WIDTH, int(h * THUMB_WIDTH / w)))
        shots.append((angle, thumb))
        print("Снимок под углом", angle)

    if shots:
        sheet = cv2.vconcat([thumb for _, thumb in shots])  # все миниатюры одна под другой
        row = 0
        for angle, thumb in shots:
            cv2.putText(sheet, f"{angle:+d} deg", (8, row + 25), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 255, 255), 2)
            row += thumb.shape[0]
        if cv2.imwrite("tilt_sheet.jpg", sheet):
            print("Сохранён tilt_sheet.jpg")
        else:
            print("Не удалось сохранить tilt_sheet.jpg")
        if _simulator_preview is not None:
            ImageViewer().imshow("tilt_sheet", sheet)
finally:
    servo.set_angle(0)
    camera.stop()
