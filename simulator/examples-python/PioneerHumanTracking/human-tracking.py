# @simulator-browser
# @tutorial
# Распознавание позы на фотографии с MediaPipe.
# Учебный кадр NASA S63-01755 поставляется с симулятором.

import cv2
from pioneer_mediapipe import estimate_pose, read_demo_image


# Индексы точек MediaPipe: плечи, локти, кисти, таз, колени и стопы.
connections = (
    (11, 12), (11, 13), (13, 15), (12, 14), (14, 16),
    (11, 23), (12, 24), (23, 24), (23, 25), (25, 27),
    (24, 26), (26, 28), (27, 29), (29, 31), (28, 30), (30, 32),
)
image = read_demo_image()
landmarks = estimate_pose(image)
preview = cv2.cvtColor(image, cv2.COLOR_RGB2BGR)

if not landmarks:
    print("На фотографии не удалось распознать позу.")
else:
    print(f"Точек позы: {len(landmarks)}")
    nose = landmarks[0]
    print(f"Нос (x, y, z): {nose['x']:.3f}, {nose['y']:.3f}, {nose['z']:.3f}")
    print(f"Видимость точки носа: {nose['visibility']:.2f}")

    # x и y заданы в долях ширины и высоты, z — относительная глубина.
    # Рисуем только достаточно видимые точки внутри фотографии.
    height, width = preview.shape[:2]
    pixels = {}
    for index, point in enumerate(landmarks):
        x, y = point["x"], point["y"]
        if point["visibility"] >= 0.5 and 0 <= x < 1 and 0 <= y < 1:
            pixels[index] = (int(x * width), int(y * height))

    for start, end in connections:
        if start in pixels and end in pixels:
            cv2.line(preview, pixels[start], pixels[end], (32, 255, 255), 2)
    for pixel in pixels.values():
        cv2.circle(preview, pixel, 4, (64, 255, 64), -1)

cv2.imshow("MediaPipe — поза на фотографии", preview)
