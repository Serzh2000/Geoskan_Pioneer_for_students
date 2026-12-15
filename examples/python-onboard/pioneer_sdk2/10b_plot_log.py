"""Строит графики по CSV из примера 10 или по встроенным учебным данным.

python 10b_plot_log.py flight_20261014_120000.csv
"""
import csv
import io
import sys
import matplotlib.pyplot as plt

rows = []
if len(sys.argv) > 1:
    source = open(sys.argv[1], encoding="utf-8")
    output = sys.argv[1].replace(".csv", ".png")
else:
    print("Используем учебные данные. Для своего журнала передайте путь к CSV.")
    source = io.StringIO("t,x,y,z\n0,0,0,0\n1,0,0,0.7\n2,1,0,1\n3,1,1,1\n4,1,1,0\n")
    output = "flight_demo.png"
with source as file:
    for row in csv.DictReader(file):
        if row["x"] not in ("", "None"):           # пропускаем строки без координат
            rows.append({k: float(row[k]) for k in ("t", "x", "y", "z")})

t = [r["t"] for r in rows]
fig, (top, side) = plt.subplots(1, 2, figsize=(11, 4.5))

top.plot([r["x"] for r in rows], [r["y"] for r in rows], marker=".")
top.set_title("Вид сверху")
top.set_xlabel("x, м")
top.set_ylabel("y, м")
top.axis("equal")
top.grid(True)

side.plot(t, [r["z"] for r in rows])
side.set_title("Высота от времени")
side.set_xlabel("t, с")
side.set_ylabel("z, м")
side.grid(True)

plt.tight_layout()
plt.savefig(output, dpi=150)
print(f"Графики сохранены: {output}")
plt.show()
