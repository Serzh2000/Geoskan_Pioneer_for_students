-- Данный скрипт реализует полет по заданным точкам в системе позиционирования
-- Настройте SwA на 8-й канал. Переключите его в верхнее положение, чтобы запустить маршрут.


-- Упрощение вызова функции распаковки таблиц из модуля tabl

local unpack = table.unpack

-- Количество светодиодов на базовой плате

-- Создание порта управления светодиодами

local rc = Sensors.rc -- считывание положения тумблеров 






-- Таблица точек полетного задания в формате {x,y,z}
local points = {
        {0, 2, 1},
        {0, 1, 1},
        {0, 2, 1},
        {0, 1, 1}
}
-- Счетчик точек
local curr_point = 1

-- Функция, изменяющая цвет светодиодов и выполняющая полет к следующей точке
local function nextPoint()
    -- Текущий цвет. % - остаток от деления, # - размер таблицы. Такая конструкция использована,
    -- чтобы цвета продолжали меняться, даже если точек больше, чем цветов в таблице
   
    -- Изменение цвета светодиодов                                                         

    -- Полет к текущей точке, если её номер не больше количества заданных точек
    if(curr_point <= #points) then
        Timer.callLater(1, function()
            -- Команда полета к точке в системе позиционирования
            ap.goToLocalPoint(unpack(points[curr_point]))
            -- Инкрементация переменной текущей точки
            curr_point = curr_point + 1
        end)
    -- Посадка, если номер текущей точки больше количества заданных точек
    else
        Timer.callLater(1, function()
            -- Команда на посадку
            ap.push(Ev.MCE_LANDING)
        end)
    end
end

-- Функция обработки событий, автоматически вызывается автопилотом
function callback(event)
    -- Когда коптер поднялся на высоту взлета Flight_com_takeoffAlt, переходим к полету по точкам
    if(event == Ev.TAKEOFF_COMPLETE) then
        Timer.callLater(5, nextPoint)
    end
    -- Когда коптер достиг текущей точки, переходим к следующей
    if(event == Ev.POINT_REACHED) then
        Timer.callLater(5, nextPoint)
    end
    
   
end



-- Предстартовая подготовка

startTimer = Timer.new(1, function()
    local rc_chans = table.pack(rc())
    if (rc_chans[8] or 0) > 0 then
        startTimer:stop()
        curr_point = 1
        ap.push(Ev.MCE_PREFLIGHT)
        Timer.callLater(6, function() ap.push(Ev.MCE_TAKEOFF) end)
    end
end)
-- Пока маршрут не запущен, проверяем положение тумблера раз в секунду.
startTimer:start()









