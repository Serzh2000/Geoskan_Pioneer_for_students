# Строй по относительной позиции. Запускают на втором и третьем дронах; ведущий - дрон 1 с программой
# swarm_05_follow_leader.py (запустите ведомых раньше). У каждого дрона своё место в строю, оно выбирается
# по месту в отсортированном списке участников без ведущего. Смещения заданы в метрах по осям сцены.
from pioneer_sdk2 import Pioneer
from pioneer_swarm import PioneerSwarmUnit
import time

LEADER = 'pioneer1'
SLOTS = [(-1.0, 1.0), (-1.0, -1.0), (-2.0, 0.0)]

pioneer = Pioneer()
swarm = PioneerSwarmUnit()
neighbours = swarm.get_unit_list()
followers = sorted([swarm.id] + [unit_id for unit_id in neighbours if unit_id != LEADER])
slot = followers.index(swarm.id)

if LEADER not in neighbours:
    print('Ведущий', LEADER, 'не найден в сети')
elif slot >= len(SLOTS):
    print(swarm.id, ': свободного места в строю нет')
else:
    dx, dy = SLOTS[slot]
    print(swarm.id, ': моё место в строю', dx, dy)
    if pioneer.arm():
        if pioneer.takeoff():
            for step in range(60):
                result = swarm.get_telemetry_from_unit(LEADER, timeout_sec=2.0)
                if result is None:
                    print('Ведущий', LEADER, 'не найден в сети')
                    break
                leader = result[1]['navigation/local/position']
                pioneer.go_to_local_point(x=leader.x + dx, y=leader.y + dy, z=1.0)
                time.sleep(0.5)
            pioneer.land()
        else:
            pioneer.disarm()
swarm.close()
