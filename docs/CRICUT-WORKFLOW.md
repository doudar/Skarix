# Print and cut with Skarix

Skarix retains CriProx's shared design, print, material, and cutting tools. Explore 5 cutting has been physically tested on macOS.

## Prepare a design

1. On Home, choose **Meet Skarix** for an editable example or open the **Editor** to import artwork.
2. Choose a machine and set physical artwork dimensions. For registered printing, choose Letter or A4 paper. For **Joy 2**, follow [Joy 2](#joy-2).
3. Arrange copies, inspect **Show cuts**, and check the contours. To follow a transparent image, select the artwork, open **Edit design**, and choose **Trace outline**.
4. Choose a material and review pressure and passes. **Manage materials** retains cached Design Space materials and local presets.

## Import SVG labels

Use **Add artwork** for a single label. Set the page size in your drawing app before exporting. Skarix uses the SVG’s physical dimensions and scales down artwork that exceeds the available area. **Import labels from grouped SVG** creates one design per top-level group. A single LibreOffice or OpenOffice page with an empty master group stays together at its page size.

Keep the SVG under 10 MB and embed PNG graphics directly in the file (24 megapixels total). Skarix uses installed fonts. To keep exact lettering across computers, convert text to paths before exporting. If the file contains linked graphics, scripts or unsupported styling, check the message beside **Add artwork** and export a plain SVG or PNG.

## Prepare and print

Open **Print & cut** and prepare marked sheets. Each page receives registration marks and matching contours. Inspect the PDF preview and clearance warnings.

Use matching paper, actual size/100% scale, no fit/shrink and no headers. Save the PDF and matching job together. An unrelated Design Space mat cannot substitute for Skarix's generated coordinates.

Black marks print; editor clearance guides do not. Artwork crossing marks or page edges blocks preparation. Source resolution, DPI and printer scaling all affect output quality.

## Create and refine artwork

Choose **Add shape** to open the preset picker; choosing a shape closes it. **Add text** and **Add image** stay beside it. Expand **Drawing tools & palette** for lines, polygons, freehand strokes and **Add Bézier curve**. The selected layer’s inspector shows only relevant appearance sections.

1. Expand **Gradient**, enable the fill, then choose Linear or Radial. Add color stops, adjust positions and lower stop opacity for transparent highlights. Linear angle and radial center/radius control direction.
2. Use **Effects** for blend mode, blur and shadows. Background blur softens earlier artwork in the same group; a transparent foreground fill reveals it. **Mask & clipping** contains artwork within a shape and adds feathering or an edge fade. These effects print, but do not move blade paths.
3. Use **Texture** on shapes or text (including text on a path) for seeded procedural surfaces or a tiled embedded photo. Select an image layer to reveal **Image adjustments**. Keep the original image and refine exposure, contrast, saturation, temperature or sharpening.
4. For text on a path, add a shape or closed polygon, select the text, and expand **Text on a path**. Choose the guide and Inner, Middle or Outer placement. Adjust position, alignment and font size to fit the lettering. Hiding the guide leaves the text visible; deleting it restores straight text.
5. Shift-click layer rows or canvas objects to select several. **Align & distribute** aligns to the selection bounds or spaces centers evenly. **Group selected** creates an editable group; its dimensions, rotation, masks and effects apply to the combined artwork. Select a child in Layers to edit it. Reset group effects, mask, blend and opacity before ungrouping to preserve appearance.
6. Use the eye and lock controls in **Layers** to hide output or prevent edits. Hidden artwork does not print and hidden cut paths do not cut. Unlock a layer before editing it. Group visibility and locking also apply to its children.
7. Toggle **Grid** and **Snap** above the canvas. Set spacing under **Canvas & cut settings → Grid settings**. The grid never prints. Exact values typed in fields or sent through MCP are retained; snapping applies to pointer drawing, movement and resizing.

Expand **Canvas & cut settings** when you need dimensions, background or border settings. Before saving and printing, inspect the artwork and pink cut outlines, especially after hiding cut layers.

## Trace a sticker outline

In **Edit design**, choose **Trace outline**. Start with a transparent PNG for a shaped sticker. An opaque photo traces around its frame. The trace follows visible artwork within the canvas and ignores the canvas background and reference overlay.

Set **Border width (mm)** and inspect the pink preview. Separate pieces can become one sticker when their borders meet. Turn on **Cut interior holes** for openings such as the center of a ring. Tiny specks and holes below 0.25 mm² are skipped.

Choose **Apply outline** to replace the previous cuts and fitted border. You can edit the new paths in Layers, Undo the change, or trace again after changing the artwork. Save the design to the sheet to use those paths for printing and cutting.

## Adjust the cut border

In the designer, change **Cut border** to automatically fit the cut around visible artwork. Set the gap with **Border width** and the printed line thickness with **Border stroke**; a stroke of 0 hides the printed line. Choose **Inside** (default), **Centered** or **Outside** to place the printed stroke relative to the cut line. Border changes replace the previous fitted outline and printed border. You can also use **Fit Cut** after editing artwork to refit its outline. Grid, radial and scatter repeats are included in full, including copies inside transformed groups.

Drag numeric fields left or right to decrease or increase values, or click and type an exact value. Review the pink cut preview before saving to the sheet.

## Before connecting a cutter

Skarix generates the artwork, print PDF and matching contours. Direct control also requires the installed Design Space engine (Bifrost) and device helper (DeviceIO). On Windows and macOS, Skarix checks the four engine files against verified sets regardless of the app or installer version. For setup and troubleshooting, see [Design Space compatibility](INSTALLATION.md#design-space-compatibility-for-direct-cutting).

Quit Design Space before connecting in Skarix. After an update, select the same cutter model and use the same Windows or macOS account so Skarix can try your saved key. The cutter must authenticate on every connection.

## Joy 2

In **Editor → Sheet setup**, choose **Joy 2**. Skarix also picks a matching Joy 2 material. Direct control requires the Windows or Linux desktop app and Bluetooth LE. Both workflows are experimental. A matless cut has been physically tested on Linux. Pen drawing, Print Then Cut and Joy 2 on Windows still need hardware testing. Start with a small design. See the [Joy 2 quick start guide](https://help.cricut.com/hc/en-us/articles/36545520180887-Cricut-Joy-2-Quick-Start-Guide).

### Joy 2 on Windows

For first-time setup, follow the Design Space prompts, then close Design Space before connecting in Skarix.

### Joy 2 on Linux

Cricut does not make Design Space for Linux, so Skarix gets what it needs during setup.

#### Before you set up Joy 2 on Linux

Cricut has not approved this, and it may break [Cricut’s Terms of Use](https://cricut.com/en/legal#terms-of-use). Setup downloads Cricut’s Windows app and keeps part of it. It also signs in to your Cricut account the way Design Space does, because Cricut has no sign-in for other apps. The terms limit how Cricut’s software and account service may be used, and say Cricut can close accounts that break them. Read the terms and decide for yourself. Skarix asks you to agree before it downloads anything or opens the sign-in page. Designing, printing and exporting need none of this.

#### Set up and connect

Open **Settings → Cricut Setup**, choose **Set up Joy 2** and follow the steps. This page appears only on Linux. You do this once, and it takes about five minutes. You need an internet connection, about 1 GB of free space and a Cricut account.

1. **Get the cutting engine.** Skarix downloads Design Space for Windows from Cricut (410 MB), checks it, keeps the four engine files and deletes the rest. They are saved in `~/.local/share/skarix/engine`. Nothing from Cricut comes with Skarix.
2. **Sign in to Cricut.** Cricut’s own page opens in a new window, with its address in the title bar. Skarix uses the sign-in for one request, to get the key your Joy 2 asks for. It saves the key in protected storage and forgets the sign-in. Without a desktop keyring such as KWallet or GNOME Keyring, the key is kept only until you close Skarix.
3. **Cut without pauses (optional).** Linux talks to a Joy 2 slowly, so it can stop for a few seconds between shapes. This step asks for your password once and installs a small helper, `/usr/local/libexec/skarix-link`, that may change the speed of a Bluetooth connection and does nothing else. To remove it, run `sudo rm /usr/local/libexec/skarix-link`.
4. **Connect your Joy 2.** Turn it on and keep it nearby. Do not pair it in your Bluetooth settings.

Choose **Make a test cut** at the end to try a small heart on Smart Vinyl. To run setup again, go back to **Settings → Cricut Setup**.

| If this happens | Try this |
| --- | --- |
| Skarix cannot find your Joy 2 | Turn it off and on, and move it closer. Close the Cricut app on every phone, tablet and computer, because the Joy 2 accepts one connection at a time. |
| Joy 2 loads, measures and ejects the vinyl without cutting | Read the message in **Print & cut**. Usually the piece is too short. Try one at least 13 cm (5 in) long. |
| Skarix cannot find a Bluetooth adapter | Check that Bluetooth is on and that no virtual machine is using the adapter. A USB Bluetooth adapter works too. |
| The saved key is refused | Choose **Set up Joy 2** and sign in to Cricut again. |
| The faster cutting step fails | Skip it. Cutting works without it, with pauses. It needs `pkexec` and `setcap`, which most desktops include. |

### Joy 2 Print Then Cut

Print on a full page and cut one numbered half at a time. Use a **4.5 × 12 inch LightGrip mat** and a Joy 2 fine-point blade. See [Cricut’s Joy 2 Print Then Cut guide](https://help.cricut.com/hc/en-us/articles/38613888983831-How-to-Print-Then-Cut-with-Cricut-Joy-2) for material and printer recommendations.

1. Select **US Letter** or **A4** in **Sheet setup**. Open **Print & cut** and choose **Print Then Cut**. The Joy 2 **Printable Sticker Paper** preset starts at 160 g for two passes, intended to cut through the backing. Check the settings for your material and test on scrap first.
2. Choose **Prepare print sheets**. Check the preview because Skarix rearranges stickers to fit each half while preserving their size and rotation. The available area per half is 82.25 × 253.7 mm on Letter or 79.3 × 271.3 mm on A4. Resize any sticker that cannot fit by itself.
3. Print the prepared pages in portrait orientation at **100% / Actual size**. Trim each sheet along the dashed center line. Keep the printed mat numbers and all black registration marks intact.
4. Connect the cutter and select the mat number matching the printed half. Place that half face up, aligned with the upper-left corner of the adhesive grid, with the top edge toward the machine.
5. Confirm that you printed at actual size and that the blade and mat are ready. Choose **Cut mat** and guide the mat to the rollers when prompted. The Joy 2 loads and unloads automatically. Each half requires its own successful registration scan. If a scan fails, check the print scale, marks and placement before trying again.
6. Repeat with each remaining numbered half. Skip any blank half.

### Joy 2 without a mat

1. Open **Print & cut**, choose **Matless** and select the Joy 2 **Smart Vinyl** preset. The blade defaults to 60 g and one pass. Skarix accepts 5–250 g and 1–5 passes for Joy 2 cuts.
2. Review the selected sheet. Skarix trims blank space around the group while keeping the paths at their original size and spacing. If they span more than 114.3 mm (4.5 in) across, choose **Auto arrange** or resize the designs.
3. Choose **Cut all paths** (default), **Draw all paths**, or **Draw open paths, cut closed paths**. Drawing follows the same contours as cutting. The pen uses one pass at 60 g.
4. Connect the cutter. Install the blade for cutting or the pen for drawing and mixed jobs.
5. Use 5.5-inch Smart Vinyl. Allow 12.7 mm on each side, 25.4 mm above the design and 12.7 mm below. Use at least 101.6 mm (4 in) of vinyl even for a small design, and cut it a little longer, because Joy 2 ejects vinyl that measures short. See [Cricut’s Smart Materials guide](https://help.cricut.com/hc/en-us/articles/1500007912041-All-About-Smart-Materials).
6. Confirm the material and tool, then choose **Start job**. Feed the vinyl straight when prompted. Loading, measurement and unloading are automatic. In a mixed job the pen goes first. When prompted, replace it with the blade and choose **Resume**.

## Direct Explore 5 cutting

The native controller supports Explore 5 over Windows USB/BLE and macOS BLE. On Windows, USB is preferred and Bluetooth remains experimental. On macOS, direct control is limited to Explore 5 over Bluetooth LE. Physical testing on Mac used the engine from Design Space 10.8.81. The newer engine still needs hardware testing.

Choose the exact model in **Cutting method**. Model labels are platform-independent; the native Cricut provider uses inspected components from the installed Design Space app on Windows or macOS. Maker 5 now has experimental direct connection and registered cutting through its own runtime factory and machine-family key. It requires a Maker 5 material profile imported from Design Space or created in Manage materials. Explore 5 presets cannot be reused as Maker 5 presets automatically. Maker 5 has not been physically tested.

Original Joy and retired models without Print Then Cut cannot prepare registered pages. Older Explore and Maker models, Joy Xtra and Venture need a separate legacy driver before direct connection is available. They remain selectable for external workflows. Silhouette and other manufacturers can use separate providers; no Silhouette driver is implemented yet.

1. Use the inspected Design Space setup and connect one powered-on Explore 5. If no saved key exists, follow the app's Design Space sign-in and connection flow, then close Design Space.
2. Review the printed page, contours, material, pressure and passes.
3. Secure the page face-up in portrait orientation at the upper-left of the 12 × 12 inch mat's adhesive grid, arrow toward the machine. Keep all marks visible.
4. Confirm actual-size printing, fine-point blade and mat readiness. Choose **Cut sheet**, then press the device Load button when prompted.
5. Watch registration and cutting status. Failed scans cancel instead of bypassing registration. Pause/resume and cancel remain available. Wait for completion and idle before unloading.

Prior CriProx work confirmed one full USB sticker sheet at 80 g and one pass. This does not validate every material, paper size or layout. Check alignment on inexpensive material before production.

## Captured templates and external workflows

The optional captured-template workflow retains its saved Design Space cut project. Use its corresponding template and actual-size page; it cannot be substituted for a generated-sheet direct-cut job. Artwork-only exports do not independently register a printed page.

AI can prepare artwork and layouts only. The human reviews output and operates printers/cutters.

See [features](FEATURES.md), [integration notes](EXPLORE-5-INTEGRATION.md), and the [official guide](https://help.cricut.com/hc/en-us/articles/360009387274-How-to-Print-Then-Cut-in-Design-Space).

Text on a closed path wraps across the 0%/100% position, keeping letters visible as they cross the start of a circle or polygon. Artwork outside the canvas or cut outline is still clipped.


## Building a detailed illustration

Name related layers and group logical parts (for example Frame, Wheels and Woodland). Expand
or collapse groups, follow hierarchy breadcrumbs and use **Selected part detail** to inspect
small geometry. The existing group transforms and effects still apply to the whole part.

In the designer, use **Reference overlay** for an embedded photo guide. Adjust visibility,
opacity and position while drawing; the reference is never included in print or cut output.
Save the native project to retain both the editable illustration and its reference.

Use **Repeat pattern** on a print layer for spokes, tread or foliage. Copies share one source,
so editing that source updates the pattern. Keep copies inside the intended canvas/cut contour.
A repeated print layer does not create repeated cut paths. **Artwork materials** reuse gradients,
textures and softness; they are not physical cutter material settings.

Before printing, hide the reference to judge the artwork, inspect the rendered preview and
pink cut contour, and save your project. All printing and cutting still require your normal
review and explicit actions in the app.
