<div align="center">

# sutadyu

**把探针面板变成一座可以散步的绘本小镇——每台服务器一只小鸡。**

[![release](https://img.shields.io/github/v/release/akanotanin/monitor-theme-sutadyu?color=c8824e&label=release)](https://github.com/akanotanin/monitor-theme-sutadyu/releases)
[![license](https://img.shields.io/github/license/akanotanin/monitor-theme-sutadyu?color=7f9a5e)](LICENSE)

<img src="preview.png" alt="绘本小镇" width="100%">

</div>

## 这是什么

一个给 [Monitor](https://github.com/akanotanin) 探针面板用的网页主题。它把节点数据做成一座
正交俯视的小镇：每台服务器是一只小鸡，在线就在街上溜达，掉线就蹲着不动、那户人家熄灯。
点小鸡或卡片能看 CPU / 内存 / 磁盘，按 `Tab` 是完整的探针列表与走势图。

从 2.x 起整体换成**吉卜力式水彩绘本**的画风：屋顶是一条微微下弯的弧，树冠是几团揉皱的球，
暖阳配冷影，纸纹锚在世界上（跟着地面和墙走，不会隔着镜头飘）；河里有岸树的倒影和碎金，
空气里有浮尘和绕镇的飞鸟。界面也换成纸面——衬线标题、圆角纸卡、软阴影。

<table>
<tr>
<td width="50%"><img src="docs/day.jpg" alt="白天"></td>
<td width="50%"><img src="docs/dusk.jpg" alt="黄昏"></td>
</tr>
<tr>
<td align="center"><sub>白天：云影缓慢掠过草地，野花成片开</sub></td>
<td align="center"><sub>黄昏：暖光压得很低，窗灯一盏盏亮起来</sub></td>
</tr>
<tr>
<td><img src="docs/night.jpg" alt="夜晚"></td>
<td><img src="docs/mobile.jpg" alt="窄屏" width="46%"></td>
</tr>
<tr>
<td align="center"><sub>夜晚：换成蓝紫的一套色，只剩灯是暖的</sub></td>
<td align="center"><sub>窄屏：卡片收成「靠近才展开」</sub></td>
</tr>
</table>

## 玩法

- **小镇就是仪表盘**：一台机器掉线，它那户熄灯、停烟；小鸡会蹲在原地。
- **按 `Tab` 看列表**：点任意一行镜头就带到那台机器；点卡片看九格详情与折线图。
- **可以走动**：`WASD` 逛镇子，走近按 `E` 进店、读碑、转留声机——店里卖的是"用小镇口吻说的监控数据"。
- **昼夜跟着本地时间走**：也可以在设置里钉死白天 / 黄昏 / 夜晚。

## 操作

| 操作 | 键 |
| --- | --- |
| 走动 / 小跑 | `WASD` / 方向键 · `Shift` |
| 交互（进店、读碑、转台） | `E` |
| 探针列表 / 跳转 | `Tab` |
| 小地图 / 点击移动 | `M` |
| 关闭面板 | `E` 或 `Esc` |

## 设置

| 项 | 说明 |
| --- | --- |
| 镜头远近 | 近景看得清小鸡，远景看全小镇 |
| 小鸡名牌 | 常驻 / 靠近才展开 / 只显示状态点 / 智能 |
| 昼夜 | 跟随本地时间，或钉死白天、黄昏、夜晚 |
| 村民、影子、画质 | 关掉可以更省 GPU；帧率长期偏低会自动降档 |

## 安装与更新

面板里「从 GitHub 更新」即可。也可以下载 Release 里的 `theme.tar.gz` 手动安装：

```bash
curl -L -o theme.tar.gz https://github.com/akanotanin/monitor-theme-sutadyu/releases/latest/download/theme.tar.gz
```

主题名仍是 `sutadyu`，装完直接替换旧版本；本地存档（记事 / 好感 / 收集包）在浏览器里，不受影响。

## 开发

```bash
node tools/build.mjs                      # src/ → dist/，按 theme.json 注入 ?v=
node tools/preview-mock.mjs --port 5361   # 本地假数据预览（6 台中性机器，无真实主机名）
bash tools/pack.sh                        # 出 theme.tar.gz + sha256（可复现）
```

源码是手写的 ES 模块，没有打包器：`src/` 直接被浏览器加载，`tools/build.mjs` 只复制并注入版本号。
渲染管线在 `src/paint.js`（颜色 → 法线 → 合成三段），几何原语在 `src/util.js` 的 `MeshBatch`。

调试参数：`?paint=0` 关掉整条管线看原样 · `?edge=0` 去掉软轮廓 · `?ss=0.85` 更柔 ·
`?grade=sat=1.3,contrast=0.26` 直接改调色数值。

## 许可

MIT。第三方说明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
