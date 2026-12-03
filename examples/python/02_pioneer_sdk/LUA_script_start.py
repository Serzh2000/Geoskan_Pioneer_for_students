from pioneer_sdk import Pioneer

if __name__ == "__main__":
    pioneer = Pioneer()
    try:
        while True:
            command = (input("start — запуск Lua, stop — остановка, exit — выход: ") or "").strip().lower()
            if command in ("", "exit"):
                break
            if command == "start":
                pioneer.lua_script_control("Start")
            elif command == "stop":
                pioneer.lua_script_control("Stop")
    finally:
        pioneer.close_connection()
