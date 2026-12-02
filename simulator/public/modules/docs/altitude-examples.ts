// Short, executable missions shown in the API drawer. The GNSS examples use
// the simulator's Kudrovo start pad and the panel's GPS navigation profile.
export const barometerLuaExample = `function callback(event)
    if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
    if event == Ev.TAKEOFF_COMPLETE then
        local height = Sensors.altitude()
        local x, y = Sensors.lpsPosition()
        if height < 6 then ap.goToLocalPoint(x, y, 6) end
    end
    if event == Ev.POINT_REACHED then
        print("Барометр, м", Sensors.altitude())
        ap.push(Ev.MCE_LANDING)
    end
end
ap.push(Ev.MCE_PREFLIGHT)`;

export const gnssLuaExample = `-- Кудрово, стартовая площадка. До запуска выберите Flight_com_navSystem = 0
-- и включите плату: BoardPioneer_modules_gnss = 1.
function callback(event)
    if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
    if event == Ev.TAKEOFF_COMPLETE then
        ap.goToPoint(599022018, 305012345, 6)
    end
    if event == Ev.POINT_REACHED then ap.push(Ev.MCE_LANDING) end
end
ap.push(Ev.MCE_PREFLIGHT)`;

export const barometerPythonExample = `import time
from pioneer_sdk2 import Pioneer

pioneer = Pioneer()
try:
    if pioneer.arm() and pioneer.takeoff():
        height = pioneer.get_altitude()
        if height is not None and height < 6:
            x, y, _ = pioneer.get_local_position_lps()
            pioneer.go_to_local_point(x, y, 6, 0)
            for _ in range(300):
                if pioneer.point_reached():
                    print("Барометр, м", pioneer.get_altitude())
                    break
                time.sleep(0.1)
        pioneer.land()
finally:
    pioneer.close_connection()`;

export const gnssPythonExample = `# Кудрово. До запуска выберите Flight_com_navSystem = 0.
import time
from pioneer_sdk2 import Pioneer

pioneer = Pioneer()
try:
    if pioneer.arm() and pioneer.takeoff():
        if pioneer.go_to_global_point_relative(0, 0, 6, 0):
            for _ in range(300):
                if pioneer.point_reached():
                    print("Координаты ГНСС", pioneer.get_global_position_gps())
                    break
                time.sleep(0.1)
        pioneer.land()
finally:
    pioneer.close_connection()`;
