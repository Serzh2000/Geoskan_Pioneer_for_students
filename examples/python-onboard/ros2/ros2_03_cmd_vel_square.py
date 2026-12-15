# Квадрат скоростью: топик flight/cmd_vel (TwistStamped) и таймер на 10 Гц.
# frame_id 'map' - мировые оси, 'base_link' - оси коптера. Скорость нужно подтверждать постоянно.
import rclpy
from rclpy.node import Node
from rclpy.duration import Duration
from std_msgs.msg import Int8
from std_srvs.srv import Trigger
from geometry_msgs.msg import TwistStamped
from gs_interfaces.srv import Arm

SPEED = 0.4
LEG_TICKS = 25   # 25 тиков по 0.1 с: сторона 1 м
LEGS = [(SPEED, 0.0), (0.0, SPEED), (-SPEED, 0.0), (0.0, -SPEED)]


class SquareByVelocity(Node):
    def __init__(self):
        super().__init__('square_by_velocity')
        self.fly_state = 0
        self.tick = 0
        self.finished = False
        self.create_subscription(Int8, '/geoscan/flight/fly_state', self.on_fly_state, 10)
        self.pub = self.create_publisher(TwistStamped, '/geoscan/flight/cmd_vel', 10)
        self.timer = self.create_timer(0.1, self.on_timer)
        self.timer.cancel()
        self.arm_client = self.create_client(Arm, '/geoscan/flight/arm')
        self.takeoff_client = self.create_client(Trigger, '/geoscan/flight/takeoff')
        self.land_client = self.create_client(Trigger, '/geoscan/flight/land')

    def on_fly_state(self, msg):
        self.fly_state = msg.data

    def on_timer(self):
        leg = self.tick // LEG_TICKS
        msg = TwistStamped()
        msg.header.stamp = self.get_clock().now().to_msg()
        msg.header.frame_id = 'map'
        if leg < len(LEGS):
            msg.twist.linear.x, msg.twist.linear.y = LEGS[leg]
        else:
            self.finished = True
        self.pub.publish(msg)
        self.tick += 1

    def call_service(self, client, request):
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
    node = SquareByVelocity()
    taking_off = False
    try:
        if not node.call_service(node.arm_client, Arm.Request(timeout=5.0, retries=0)):
            node.get_logger().error('Моторы не запустились')
            return
        taking_off = node.call_service(node.takeoff_client, Trigger.Request())
        if not taking_off:
            node.get_logger().error('Взлёт отклонён')
            disarm = node.create_client(Trigger, '/geoscan/flight/disarm')
            node.call_service(disarm, Trigger.Request())
            return
        if not node.wait_until(lambda: node.fly_state == 2, 20.0):
            node.get_logger().error('Не получили подтверждение взлёта')
            return

        node.timer.reset()                       # пошёл квадрат
        if not node.wait_until(lambda: node.finished, 20.0):
            node.get_logger().warn('Таймер квадрата не завершился')
    finally:
        node.timer.cancel()
        if taking_off:
            if not node.call_service(node.land_client, Trigger.Request()) or not node.wait_until(lambda: node.fly_state == 0, 20.0):
                node.get_logger().error('Посадка не подтверждена')
        node.destroy_node()
        rclpy.shutdown()


main()
