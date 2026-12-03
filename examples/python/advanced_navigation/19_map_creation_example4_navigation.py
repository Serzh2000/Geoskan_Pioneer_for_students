import yaml
import time
import sys
from pioneer_sdk import Pioneer

# Учебная карта браузера: четыре угла сетки 10×10 с шагом 0.5 м из примера 3.
TRAINING_MAP_YAML = """\
markers:
  - {id: 0, pose: {position: {x: 0.0, y: 0.0, z: 0.0}}}
  - {id: 9, pose: {position: {x: 0.0, y: 4.5, z: 0.0}}}
  - {id: 99, pose: {position: {x: 4.5, y: 4.5, z: 0.0}}}
  - {id: 90, pose: {position: {x: 4.5, y: 0.0, z: 0.0}}}
"""


# Функция загрузки карты
def load_map(filename):
    try:
        with open(filename, encoding="utf-8") as f:
            map_data = yaml.safe_load(f)
    except FileNotFoundError:
        if sys.platform != "emscripten":
            raise
        print("Используется встроенная учебная карта.")
        map_data = yaml.safe_load(TRAINING_MAP_YAML)
    
    # Преобразуем список в словарь для быстрого поиска по ID
    # markers[id] = {x, y, z}
    markers = {}
    for m in map_data['markers']:
        markers[m['id']] = m['pose']['position']
    return markers

# Функция для навигации
def fly_mission(drone, markers_map):
    print("Начинаем полет по карте...")
    drone.arm()
    time.sleep(1) # Даем автопилоту перейти в режим готовности
    drone.takeoff()
    
    # Маршрут проходит по углам сетки и возвращается к первому маркеру.
    target_ids = [0, 9, 99, 90, 0]  # углы сетки 10x10 из 19_map_creation_example3_builder.py
    
    for target_id in target_ids:
        if target_id in markers_map:
            pos = markers_map[target_id]
            print(f"Летим к маркеру {target_id}: x={pos['x']}, y={pos['y']}")
            
            # Летим на высоту 1.5 метра над маркером
            drone.go_to_local_point(x=pos['x'], y=pos['y'], z=1.5, yaw=0)
            
            # Ждем пока долетит
            while not drone.point_reached():
                time.sleep(0.1)
                
            print("Точка достигнута!")
            time.sleep(1) # Висим 1 секунду
        else:
            print(f"Маркер {target_id} не найден на карте!")

    print("Миссия завершена, посадка.")
    drone.land()
    time.sleep(5)  # ждём, пока дрон действительно сядет

if __name__ == "__main__":
    # Загружаем карту
    try:
        markers_map = load_map("maps/field_map.yaml")
        print(f"Загружено {len(markers_map)} маркеров.")
        
        # Подключаемся к дрону
        drone = Pioneer()
        
        # Запускаем миссию
        fly_mission(drone, markers_map)
        
        drone.close_connection()
    except Exception as e:
        print(f"Ошибка: {e}")
