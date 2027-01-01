const ZERO = ptr(0);
const PTR = Process.pointerSize;

let A = {};
let C = {};
let M = {};
let oreTemplate = ZERO;
let ready = false;

function utf8(text) {
    return Memory.allocUtf8String(text);
}

function api(name, result, args) {
    const module = Process.getModuleByName("libil2cpp.so");
    return new NativeFunction(module.getExportByName(name), result, args);
}

function initApi() {
    A.domain = api("il2cpp_domain_get", "pointer", []);
    A.attach = api("il2cpp_thread_attach", "pointer", ["pointer"]);
    A.assemblies = api(
        "il2cpp_domain_get_assemblies",
        "pointer",
        ["pointer", "pointer"]
    );
    A.image = api("il2cpp_assembly_get_image", "pointer", ["pointer"]);
    A.imageName = api("il2cpp_image_get_name", "pointer", ["pointer"]);
    A.classFromName = api(
        "il2cpp_class_from_name",
        "pointer",
        ["pointer", "pointer", "pointer"]
    );
    A.parent = api("il2cpp_class_get_parent", "pointer", ["pointer"]);
    A.methodFromName = api(
        "il2cpp_class_get_method_from_name",
        "pointer",
        ["pointer", "pointer", "int"]
    );
    A.invoke = api(
        "il2cpp_runtime_invoke",
        "pointer",
        ["pointer", "pointer", "pointer", "pointer"]
    );
    A.unbox = api("il2cpp_object_unbox", "pointer", ["pointer"]);
    A.classType = api("il2cpp_class_get_type", "pointer", ["pointer"]);
    A.typeObject = api("il2cpp_type_get_object", "pointer", ["pointer"]);

    A.classCount = api(
        "il2cpp_image_get_class_count",
        "pointer",
        ["pointer"]
    );
    A.classAt = api(
        "il2cpp_image_get_class",
        "pointer",
        ["pointer", "pointer"]
    );
    A.classMethods = api(
        "il2cpp_class_get_methods",
        "pointer",
        ["pointer", "pointer"]
    );
    A.methodName = api(
        "il2cpp_method_get_name",
        "pointer",
        ["pointer"]
    );
    A.returnType = api(
        "il2cpp_method_get_return_type",
        "pointer",
        ["pointer"]
    );
    A.typeName = api("il2cpp_type_get_name", "pointer", ["pointer"]);
}

function invoke(method, self, args) {
    args = args || [];

    const argv = args.length
        ? Memory.alloc(args.length * PTR)
        : ZERO;

    for (let i = 0; i < args.length; i++) {
        argv.add(i * PTR).writePointer(args[i]);
    }

    const exception = Memory.alloc(PTR);
    exception.writePointer(ZERO);

    return A.invoke(method, self || ZERO, argv, exception);
}

function findMethod(klass, name, parameterCount) {
    let current = klass;

    while (!current.isNull()) {
        const method = A.methodFromName(
            current,
            utf8(name),
            parameterCount
        );

        if (!method.isNull()) {
            return method;
        }

        current = A.parent(current);
    }

    throw new Error("Method not found: " + name);
}

function images() {
    const result = [];
    const size = Memory.alloc(PTR);
    const assemblies = A.assemblies(A.domain(), size);
    const count = Number(size.readU64());

    for (let i = 0; i < count; i++) {
        const assembly = assemblies.add(i * PTR).readPointer();
        const image = A.image(assembly);

        if (!image.isNull()) {
            result.push({
                image: image,
                name: A.imageName(image).readUtf8String()
            });
        }
    }

    return result;
}

function initUnity() {
    const coreEntry = images().find(function (entry) {
        return entry.name.indexOf("UnityEngine.CoreModule") !== -1;
    });

    if (!coreEntry) {
        throw new Error("UnityEngine.CoreModule not found");
    }

    const core = coreEntry.image;

    function unityClass(namespace, name) {
        const klass = A.classFromName(
            core,
            utf8(namespace),
            utf8(name)
        );

        if (klass.isNull()) {
            throw new Error("Class not found: " + namespace + "." + name);
        }

        return klass;
    }

    C.GameObject = unityClass("UnityEngine", "GameObject");
    C.Object = unityClass("UnityEngine", "Object");
    C.Resources = unityClass("UnityEngine", "Resources");
    C.Camera = unityClass("UnityEngine", "Camera");
    C.Transform = unityClass("UnityEngine", "Transform");

    M.findObjects = findMethod(C.Resources, "FindObjectsOfTypeAll", 1);
    M.instantiate = findMethod(C.Object, "Instantiate", 1);
    M.getName = findMethod(C.Object, "get_name", 0);
    M.mainCamera = findMethod(C.Camera, "get_main", 0);
    M.getTransform = findMethod(C.GameObject, "get_transform", 0);
    M.setActive = findMethod(C.GameObject, "SetActive", 1);
    M.getPosition = findMethod(C.Transform, "get_position", 0);
    M.getForward = findMethod(C.Transform, "get_forward", 0);
    M.setPosition = findMethod(C.Transform, "set_position", 1);
}

function objectName(object) {
    const string = invoke(M.getName, object);

    if (string.isNull()) {
        return "";
    }

    const lengthOffset = PTR * 2;
    const length = string.add(lengthOffset).readS32();
    return string.add(lengthOffset + 4).readUtf16String(length) || "";
}

function findBigSunstone() {
    const gameObjectType = A.typeObject(A.classType(C.GameObject));
    const array = invoke(M.findObjects, ZERO, [gameObjectType]);

    if (array.isNull()) {
        throw new Error("Unity object search returned null");
    }

    // arm64 Il2CppArray: max_length at 24, elements at 32.
    const count = Number(array.add(24).readU64());

    for (let i = 0; i < count; i++) {
        const object = array.add(32 + i * PTR).readPointer();

        if (object.isNull()) {
            continue;
        }

        let name;

        try {
            name = objectName(object).toLowerCase();
        } catch (_) {
            continue;
        }

        if (
            name.indexOf("big") !== -1 &&
            name.indexOf("sunstone") !== -1
        ) {
            return object;
        }
    }

    throw new Error(
        "Big Sunstone not loaded. Enter the mine and stand near one first."
    );
}

function readVector(method, transform) {
    const boxed = invoke(method, transform);
    const value = A.unbox(boxed);

    return {
        x: value.readFloat(),
        y: value.add(4).readFloat(),
        z: value.add(8).readFloat()
    };
}

function boolPointer(value) {
    const pointer = Memory.alloc(4);
    pointer.writeS32(value ? 1 : 0);
    return pointer;
}

function spawnOre() {
    if (!ready) {
        throw new Error("Mod is still loading");
    }

    A.attach(A.domain());

    if (oreTemplate.isNull()) {
        oreTemplate = findBigSunstone();
    }

    const camera = invoke(M.mainCamera, ZERO);

    if (camera.isNull()) {
        throw new Error("Main camera unavailable");
    }

    const cameraTransform = invoke(M.getTransform, camera);
    const position = readVector(M.getPosition, cameraTransform);
    const forward = readVector(M.getForward, cameraTransform);

    const clone = invoke(M.instantiate, ZERO, [oreTemplate]);

    if (clone.isNull()) {
        throw new Error("Big Sunstone clone failed");
    }

    invoke(M.setActive, clone, [boolPointer(false)]);

    const transform = invoke(M.getTransform, clone);
    const newPosition = Memory.alloc(12);

    newPosition.writeFloat(position.x + forward.x * 1.4);
    newPosition.add(4).writeFloat(position.y + forward.y * 1.4);
    newPosition.add(8).writeFloat(position.z + forward.z * 1.4);

    invoke(M.setPosition, transform, [newPosition]);
    invoke(M.setActive, clone, [boolPointer(true)]);

    toast("Big Sunstone spawned");
}

function hookRootChecks() {
    const hooked = {};
    let count = 0;

    images().forEach(function (entry) {
        if (entry.name.indexOf("Assembly-CSharp") === -1) {
            return;
        }

        const classCount = Number(A.classCount(entry.image));

        for (let i = 0; i < classCount; i++) {
            const klass = A.classAt(entry.image, ptr(i));
            const iterator = Memory.alloc(PTR);
            iterator.writePointer(ZERO);

            while (true) {
                const method = A.classMethods(klass, iterator);

                if (method.isNull()) {
                    break;
                }

                const name = A.methodName(method).readUtf8String();
                const returnType = A.typeName(
                    A.returnType(method)
                ).readUtf8String();

                const candidate =
                    /root|jailbreak|modded|modifiedclient/i.test(name) &&
                    /^(is|has|check|get_)/i.test(name);

                if (returnType !== "System.Boolean" || !candidate) {
                    continue;
                }

                const address = method.readPointer();

                if (address.isNull() || hooked[address.toString()]) {
                    continue;
                }

                hooked[address.toString()] = true;

                Interceptor.attach(address, {
                    onLeave: function (retval) {
                        retval.replace(0);
                    }
                });

                count++;
            }
        }
    });

    console.log("[Kimi] Root/modified checks hooked: " + count);
}

function toast(text) {
    console.log("[Kimi] " + text);

    if (!Java.available) {
        return;
    }

    Java.perform(function () {
        const activity =
            Java.use("com.unity3d.player.UnityPlayer").currentActivity.value;

        if (!activity) {
            return;
        }

        Java.scheduleOnMainThread(function () {
            Java.use("android.widget.Toast")
                .makeText(activity, text, 1)
                .show();
        });
    });
}

let listenerId = 0;

function createMenu() {
    if (!Java.available) {
        setTimeout(createMenu, 1000);
        return;
    }

    Java.perform(function () {
        const activity =
            Java.use("com.unity3d.player.UnityPlayer").currentActivity.value;

        if (!activity) {
            setTimeout(createMenu, 1000);
            return;
        }

        Java.scheduleOnMainThread(function () {
            const Layout = Java.use("android.widget.LinearLayout");
            const Button = Java.use("android.widget.Button");
            const Params = Java.use(
                "android.view.ViewGroup$LayoutParams"
            );
            const ClickInterface = Java.use(
                "android.view.View$OnClickListener"
            );

            const layout = Layout.$new(activity);
            layout.setOrientation(1);
            layout.setBackgroundColor(0xdd101010);

            function addButton(text, action) {
                const button = Button.$new(activity);
                button.setText(text);

                const Listener = Java.registerClass({
                    name: "com.kimi.Listener" + (++listenerId),
                    implements: [ClickInterface],
                    methods: {
                        onClick: function () {
                            try {
                                action();
                            } catch (error) {
                                toast(error.message || String(error));
                            }
                        }
                    }
                });

                button.setOnClickListener(Listener.$new());
                layout.addView(button);
            }

            addButton("KIMI: BIG SUNSTONE x1", spawnOre);

            addButton("KIMI: BIG SUNSTONE x10", function () {
                for (let i = 0; i < 10; i++) {
                    spawnOre();
                }
            });

            activity.addContentView(layout, Params.$new(-2, -2));
            toast("Kimi test menu loaded");
        });
    });
}

function boot() {
    if (!Process.findModuleByName("libil2cpp.so")) {
        setTimeout(boot, 500);
        return;
    }

    try {
        initApi();
        initUnity();
        hookRootChecks();
        ready = true;
        toast("Enter the mine before spawning");
    } catch (error) {
        console.log("[Kimi] " + error.stack);
        setTimeout(boot, 2000);
    }
}

setTimeout(boot, 500);
setTimeout(createMenu, 3000);
