"""Учебный полёт в симуляторе, Мини 2 SDK2, площадка «Кудрово»."""

import time

from pioneer_sdk2 import Pioneer

pioneer = Pioneer()
try:
    if pioneer.get_nav_system().name != "GPS":
        raise SystemExit("Выберите режим GPS")
    if not pioneer.arm():
        raise SystemExit("Моторы не запустились")
    try:
        if not pioneer.takeoff():
            raise SystemExit("Взлёт не подтверждён")
        if not pioneer.go_to_global_point_relative(0.000018, 0.0000179, 5, 0):
            raise SystemExit("GPS-команда отклонена")
        for _ in range(600):
            if pioneer.point_reached():
                break
            time.sleep(0.1)
        else:
            raise SystemExit("Точка не достигнута")

        gps = pioneer.get_global_position_gps()
        if gps is None:
            print("Данные ГНСС недоступны")
        else:
            lat, lon, alt = gps
            print(f"ГНСС: {lat:.7f}, {lon:.7f}, {alt:.2f} м")
    finally:
        pioneer.land()
finally:
    pioneer.close_connection()
