import time

import cv2
import numpy as np
from pioneer_sdk import Camera, Pioneer


# Скорости вправо, вперёд и вверх в м/с, скорость поворота в рад/с.
STOP = (0, 0, 0, 0)
MOVEMENT = {
    ord("w"): (0, 0.8, 0, 0),
    ord("s"): (0, -0.8, 0, 0),
    ord("a"): (-0.8, 0, 0, 0),
    ord("d"): (0.8, 0, 0, 0),
    ord("q"): (0, 0, 0, -0.6),
    ord("e"): (0, 0, 0, 0.6),
    ord("i"): (0, 0, 0.4, 0),
    ord("k"): (0, 0, -0.4, 0),
}


def land_and_wait(pioneer):
    active_states = ("TAKEOFF", "MISSION", "LANDING")
    if pioneer.get_autopilot_state() in ("TAKEOFF", "MISSION"):
        pioneer.land()
    deadline = time.monotonic() + 15
    while pioneer.get_autopilot_state() in active_states and time.monotonic() < deadline:
        time.sleep(0.1)


if __name__ == "__main__":
    print("1 — подготовка, 2 — остановка моторов, 3 — взлёт, 4 — посадка")
    print("WASD — движение, Q/E — поворот, I/K — высота, Esc — выход")
    pioneer = Pioneer()
    camera = Camera()
    movement = STOP
    valid_until = 0

    try:
        while True:
            frame = camera.get_frame()
            if frame:
                image = cv2.imdecode(np.frombuffer(frame, dtype=np.uint8), cv2.IMREAD_COLOR)
                if image is not None:
                    cv2.imshow("pioneer_camera_stream", image)

            key = cv2.waitKey(1)
            if key == 27:
                break
            if key == ord("1") and pioneer.get_autopilot_state() == "DISARMED":
                pioneer.arm()
            elif key == ord("2") and pioneer.get_autopilot_state() == "ARMED":
                pioneer.disarm()
            elif key == ord("3"):
                if pioneer.get_autopilot_state() == "DISARMED":
                    pioneer.arm()
                    time.sleep(1)
                if pioneer.get_autopilot_state() == "ARMED":
                    pioneer.takeoff()
            elif key == ord("4"):
                land_and_wait(pioneer)
            elif key in MOVEMENT:
                movement = MOVEMENT[key]
                valid_until = time.monotonic() + 0.18

            if pioneer.get_autopilot_state() == "MISSION":
                speed = movement if time.monotonic() < valid_until else STOP
                pioneer.set_manual_speed_body_fixed(*speed)
            time.sleep(0.02)
    finally:
        land_and_wait(pioneer)
        if pioneer.get_autopilot_state() == "ARMED":
            pioneer.disarm()
        cv2.destroyAllWindows()
        camera.disconnect()
        pioneer.close_connection()
