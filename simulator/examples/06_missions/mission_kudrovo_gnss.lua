-- Только для симулятора: Пионер Базовый, карта «Кудрово», режим GPS.
-- Начало сцены: 59.9022018 с. ш., 30.5012345 в. д. (WGS84).
-- Цель: 1 м к востоку, 2 м к северу, 1 м над точкой взлёта.
local latitudeE7 = 599022198
local longitudeE7 = 305012524

function callback(event)
    if event == Ev.ENGINES_STARTED then
        ap.push(Ev.MCE_TAKEOFF)
    elseif event == Ev.TAKEOFF_COMPLETE then
        ap.goToPoint(latitudeE7, longitudeE7, 1)
    elseif event == Ev.POINT_REACHED then
        local x, y, z = Sensors.lpsPosition()
        print("Положение: " .. x .. " " .. y .. " " .. z)
        ap.push(Ev.MCE_LANDING)
    elseif event == Ev.COPTER_LANDED then
        print("Посадка завершена")
    end
end

ap.push(Ev.MCE_PREFLIGHT)
