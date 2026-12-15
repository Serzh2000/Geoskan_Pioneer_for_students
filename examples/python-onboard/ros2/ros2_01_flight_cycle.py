# Полётный цикл через сервисы gs_core: arm -> takeoff -> go_to_local_point -> land -> disarm.
# Пионер Мини 2 и Пионер Базовый с Radxa. Эквивалент команд ros2 service call из документации.
import rclpy
from rclpy.node import Node
from rclpy.duration import Duration
from std_msgs.msg import Int8
from std_srvs.srv import Trigger
from gs_interfaces.srv import Arm, GoToLocalPoint

ON_LAND, ARMED, IN_SKY = 0, 1, 2   # значения топика flight/fly_state
POINT_REACHED = 6                  # событие в топике flight/callback_event


class FlightCycle(Node):
    def __init__(self):
        super().__init__('flight_cycle')
        self.fly_state = ON_LAND
        self.point_reached = False
        self.create_subscription(Int8, '/geoscan/flight/fly_state', self.on_fly_state, 10)
        self.create_subscription(Int8, '/geoscan/flight/callback_event', self.on_event, 10)
        self.arm_client = self.create_client(Arm, '/geoscan/flight/arm')
        self.takeoff_client = self.create_client(Trigger, '/geoscan/flight/takeoff')
        self.go_client = self.create_client(GoToLocalPoint, '/geoscan/flight/go_to_local_point')
        self.land_client = self.create_client(Trigger, '/geoscan/flight/land')
        self.disarm_client = self.create_client(Trigger, '/geoscan/flight/disarm')

    def on_fly_state(self, msg):
        self.fly_state = msg.data

    def on_event(self, msg):
        if msg.data == POINT_REACHED:
            self.point_reached = True

    def call_service(self, client, request):
        # Отправляем запрос и обрабатываем события, пока ждём ответ сервиса.
        future = client.call_async(request)
        rclpy.spin_until_future_complete(self, future, timeout_sec=6.0)
        return future.done() and future.result().success

    def wait_until(self, ready, seconds):
        deadline = self.get_clock().now() + Duration(seconds=seconds)
        while rclpy.ok() and not ready() and self.get_clock().now() < deadline:
            rclpy.spin_once(self, timeout_sec=0.1)
        return ready()


def main():
    rclpy.init()
    node = FlightCycle()
    armed = False
    taking_off = False
    try:
        armed = node.call_service(node.arm_client, Arm.Request(timeout=5.0, retries=0))
        if not armed:
            node.get_logger().error('Моторы не запустились')
            return
        taking_off = node.call_service(node.takeoff_client, Trigger.Request())
        if not taking_off:
            node.get_logger().error('Взлёт отклонён')
            return
        if not node.wait_until(lambda: node.fly_state == IN_SKY, 20.0):
            node.get_logger().error('Не получили подтверждение взлёта')
            return
        node.get_logger().info('Взлетели')

        go = GoToLocalPoint.Request(x=1.0, y=1.0, z=1.0, yaw=0.0, time=0.0, frame_id='map')
        if not node.call_service(node.go_client, go):
            node.get_logger().error('Команда полёта к точке отклонена')
        elif node.wait_until(lambda: node.point_reached, 20.0):
            node.get_logger().info('Долетели до точки')
        else:
            node.get_logger().warn('Не получили подтверждение прилёта к точке')
    finally:
        if taking_off:
            if node.call_service(node.land_client, Trigger.Request()) and node.wait_until(lambda: node.fly_state == ON_LAND, 20.0):
                node.get_logger().info('Сели')
            else:
                node.get_logger().error('Посадка не подтверждена')
        if armed and node.fly_state in (ON_LAND, ARMED):
            node.call_service(node.disarm_client, Trigger.Request())
        node.destroy_node()
        rclpy.shutdown()


main()
