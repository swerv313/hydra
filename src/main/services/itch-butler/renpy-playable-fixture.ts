import { mkdir, mkdtemp, realpath, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export async function exportPlayableFixture(parent:string){
  const root=await mkdtemp(path.join(await realpath(parent),"HydraGalleryTest-"));
  const saveId="HydraGalleryQA-"+randomUUID();
  const script=String.raw`define config.name = "Hydra Gallery QA"
define config.save_directory = "__SAVE_ID__"
default persistent.qa_red = True
default persistent.qa_green = False
default persistent.qa_blue = False
default persistent.qa_chapter = 2

init python:
    import json
    import os

    def qa_import(name):
        # This importer belongs to this demonstration game only.
        if name not in ("original.json", "unlocked.json"):
            return False
        try:
            with open(os.path.join(config.gamedir, name), "r", encoding="utf-8") as f:
                data = json.load(f)
            if set(data) != {"schema", "red", "green", "blue"} or data["schema"] != "hydra-gallery-qa-v1":
                return False
            if not all(type(data[key]) is bool for key in ("red", "green", "blue")):
                return False
            persistent.qa_red = data["red"]
            persistent.qa_green = data["green"]
            persistent.qa_blue = data["blue"]
            renpy.save_persistent()
            return True
        except Exception:
            return False

label start:
    jump qa_menu

label qa_menu:
    scene black
    $ count = sum((persistent.qa_red, persistent.qa_green, persistent.qa_blue))
    "Gallery entries: [count]/3. Story chapter: [persistent.qa_chapter]."
    menu:
        "Open gallery":
            jump qa_gallery
        "Import unlocked demo profile":
            if qa_import("unlocked.json"):
                "Demo profile imported. Story chapter unchanged."
            else:
                "Import failed."
            jump qa_menu
        "Restore original demo profile":
            if qa_import("original.json"):
                "Original demo profile restored."
            else:
                "Restore failed."
            jump qa_menu
        "Quit":
            $ renpy.quit()

label qa_gallery:
    call screen qa_gallery_screen
    if _return == "red":
        scene expression Solid("#ad3940")
        "Red gallery entry."
    elif _return == "green":
        scene expression Solid("#32895e")
        "Green gallery entry."
    elif _return == "blue":
        scene expression Solid("#395aa7")
        "Blue gallery entry."
    jump qa_menu

screen qa_gallery_screen():
    modal True
    frame:
        xalign 0.5
        yalign 0.5
        vbox:
            spacing 20
            text "Hydra QA gallery"
            textbutton ("Red" if persistent.qa_red else "Red - locked") action Return("red") sensitive persistent.qa_red
            textbutton ("Green" if persistent.qa_green else "Green - locked") action Return("green") sensitive persistent.qa_green
            textbutton ("Blue" if persistent.qa_blue else "Blue - locked") action Return("blue") sensitive persistent.qa_blue
            textbutton "Back" action Return("back")
`;
  try{
    const game=path.join(root,"game");await mkdir(game);
    await writeFile(path.join(game,"script.rpy"),script.replace("__SAVE_ID__",saveId),{flag:"wx"});
    const make=(unlocked:boolean)=>JSON.stringify({schema:"hydra-gallery-qa-v1",red:true,green:unlocked,blue:unlocked},null,2);
    await writeFile(path.join(game,"original.json"),make(false),{flag:"wx"});
    await writeFile(path.join(game,"unlocked.json"),make(true),{flag:"wx"});
    await writeFile(path.join(root,"README.txt"),"Hydra QA demonstration only. Install the official Ren'Py 8 SDK. In its launcher select the parent projects directory and refresh, then select this project and Launch Project. Start the game, open Gallery (1/3), import unlocked demo profile (3/3), restart, restore original demo profile (1/3). Story chapter remains 2. This uses its own unique save directory and the game's own JSON importer. No existing games or saves are accessed. The SDK is not included. Do not copy these JSON files to other games.",{flag:"wx"});
    return root;
  }catch(error){await rm(root,{recursive:true,force:true});throw error;}
}
