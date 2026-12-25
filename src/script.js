import * as THREE from 'three/webgpu'
// import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import CameraControls from 'camera-controls'
import { Inspector } from 'three/addons/inspector/Inspector.js'
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js'
import { color, deltaTime, dot, EPSILON, float, Fn, hash, If, instancedArray, instanceIndex, length, Loop, mix, pass, positionLocal, uniform, vec3 } from 'three/tsl'

/**
 * Base
 */
// Canvas
const canvas = document.querySelector('canvas.threejs')

// Scene
const scene = new THREE.Scene()

/**
 * Sizes
 */
const sizes = {
    width: window.innerWidth,
    height: window.innerHeight
}

window.addEventListener('resize', () =>
{
    // Update sizes
    sizes.width = window.innerWidth
    sizes.height = window.innerHeight

    // Update camera
    camera.aspect = sizes.width / sizes.height
    camera.updateProjectionMatrix()

    // Update renderer
    renderer.setSize(sizes.width, sizes.height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
})

/**
 * Camera
 */
// Base camera
const camera = new THREE.PerspectiveCamera(35, sizes.width / sizes.height, 0.1, 5000)
camera.position.z = 30
camera.position.y = 10
scene.add(camera)

// Controls
CameraControls.install({ THREE })
const controls = new CameraControls(camera, canvas)

/**
 * Renderer
 */
const renderer = new THREE.WebGPURenderer({
    canvas: canvas,
    antialias: true
})
renderer.toneMapping = THREE.CineonToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
renderer.setSize(sizes.width, sizes.height)
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.setClearColor(0x252028)
renderer.inspector = new Inspector()
await renderer.init()

/**
 * Post processing
 */
const renderPipeline = new THREE.RenderPipeline(renderer)
const scenePass = pass(scene, camera)
const scenePassColor = scenePass.getTextureNode('output')
const bloomPass = bloom(scenePassColor)
bloomPass.threshold.value = 0
bloomPass.strength.value = 0.15

renderPipeline.outputNode = scenePassColor.add(bloomPass)

const bloomGui = renderer.inspector.createParameters('Bloom').close()
bloomGui.add(bloomPass.threshold, 'value', 0, 2, 0.01).name('threshold')
bloomGui.add(bloomPass.strength, 'value', 0, 2, 0.01).name('strength')

/**
 * Lights
 */
const directionalLight = new THREE.DirectionalLight(0xffffff, 0.3)
directionalLight.castShadow = true
directionalLight.position.set(1, 1, 0.75).normalize().multiplyScalar(8)
directionalLight.shadow.camera.far = 16 * 3
directionalLight.shadow.camera.top = 8 * 3
directionalLight.shadow.camera.right = 8 * 3
directionalLight.shadow.camera.bottom = - 8 * 3
directionalLight.shadow.camera.left = - 8 * 3
directionalLight.shadow.mapSize.set(4096, 4096)
directionalLight.shadow.radius = 30
directionalLight.shadow.normalBias = -0.1
scene.add(directionalLight)

const ambientLight = new THREE.AmbientLight(0xe8b8ff, 0.08)
scene.add(ambientLight)

// Debug
const lightsGui = renderer.inspector.createParameters('Lights').close()

lightsGui.addColor(directionalLight, 'color').name('directionalColor')
lightsGui.add(directionalLight, 'intensity', 0, 5, 0.01).name('directionalIntensity')

lightsGui.addColor(ambientLight, 'color').name('ambientColor')
lightsGui.add(ambientLight, 'intensity', 0, 5, 0.01).name('ambientIntensity')

/**
 * Cursor
 */
const raycaster = new THREE.Raycaster()
const cursor = new THREE.Vector2()

window.addEventListener('pointermove', (event) =>
{
    cursor.x = (event.clientX / sizes.width) * 2 - 1
    cursor.y = - (event.clientY / sizes.height) * 2 + 1
})


/**
 * Spheres particles
 */
const particlePresets = {
    Low: 6000,
    Medium: 30000,
    High: 65000
}

const savedPreset = localStorage.getItem('particleQuantity') || 'Medium'

const initialPreset = particlePresets[savedPreset] ? savedPreset : 'Medium'

const count = {}
count.value = particlePresets[initialPreset]

// Buffers
const positionsBuffer = instancedArray(count.value, 'vec3')
const velocitiesBuffer = instancedArray(count.value, 'vec3')
const heatBuffer = instancedArray(count.value, 'float')

// Uniforms
const radius = uniform(0.05)
const gravityStrength = uniform(0.025)
const impactDamping = uniform(0.05)
const generalDamping = uniform(0.4)
const heatDamping = uniform(3)
const heatImpactStrength = uniform(30)
const emissiveColor = uniform(color(0xff3f0f))
const cursorPosition = uniform(vec3())
const cursorVelocity = uniform(vec3())
const cursorRadius = uniform(1.75)
const cursorStrength = uniform(0.05)
const gravityDirection = uniform(0)
const attractor = uniform(false)
const attractorPower = uniform(1)
const floorLevel = uniform(0)

// Computes
const initCompute = Fn(() =>
{
    const position = positionsBuffer.element(instanceIndex)

    // Cube volume positioning
    position.assign(vec3(
        hash(instanceIndex),
        hash(instanceIndex.add(12).mul(2)),
        hash(instanceIndex.add(23).mul(3))
    ).sub(0.5).mul(10))
})().compute(count.value)

renderer.compute(initCompute)

const updateCompute = Fn(() =>
{
    const clampedDeltaTime = deltaTime.min(1 / 30)

    // Buffers
    const aPosition = positionsBuffer.element(instanceIndex)
    const aVelocity = velocitiesBuffer.element(instanceIndex)
    const aHeat = heatBuffer.element(instanceIndex)
    
    // Center gravity
    const directionFactor = instanceIndex
        .lessThan(attractorPower.mul(1000))
        .select(float(1), float(0))
        // .oneMinus()
        .mul(attractor)

    const centerPosition = mix(
        vec3(0, 0, 0),
        cursorPosition,
        directionFactor)
    const toCenter =
     centerPosition.sub(aPosition).normalize()
    const toFloor = vec3(0, -1, 0)
    const toCenterVelocity = toCenter.mul(gravityStrength.mul(directionFactor.add(1))).mul(clampedDeltaTime)
    const toFloorVelocity = toFloor.mul(.5).mul(clampedDeltaTime)
    const gravityVelocity = mix(toCenterVelocity, toFloorVelocity, gravityDirection)
    aVelocity.addAssign(gravityVelocity)

    // Cursor
    const cursorDistance = aPosition.distance(cursorPosition)
    const cursorDistanceRatio = cursorDistance.div(cursorRadius).oneMinus().max(0)
    const _cursorVelocity =
        cursorVelocity.mul(cursorDistanceRatio)
        .mul(cursorStrength)
        .mul(mix(float(1), directionFactor.oneMinus(), attractor))
    aVelocity.addAssign(_cursorVelocity)
    aHeat.addAssign(_cursorVelocity.length().mul(50))


    // Spheres collision
    Loop({ start: instanceIndex.add(1), end: count.value, condition: '<', name: 'i' }, ({ i }) =>
    {
        // Buffers
        const bPosition = positionsBuffer.element(i)
        const bVelocity = velocitiesBuffer.element(i)
        const bHeat = heatBuffer.element(i)

        // Relation to sphere A
        const delta = bPosition.sub(aPosition)
        const distance = delta.length()
        const direction = delta.div(distance.max(EPSILON))

        // Is touching
        const radius2 = radius.mul(2)
        If(distance.lessThan(radius2), () =>
        {
            // Move away by overlap distance
            const overlap = radius2.sub(distance)
            const avoidance = direction.mul(overlap.div(2))
            aPosition.subAssign(avoidance)
            bPosition.addAssign(avoidance)

            // Apply impact velocities
            const relativeVelocity = aVelocity.sub(bVelocity)
            const impactStrength = dot(relativeVelocity, direction)
            const impactVelocity = direction.mul(impactStrength).mul(impactDamping.oneMinus())
            aVelocity.subAssign(impactVelocity)
            bVelocity.addAssign(impactVelocity)

            // Impact heat
            const heat = impactStrength.sub(0.01).max(0).mul(heatImpactStrength)
            aHeat.addAssign(heat)
            bHeat.addAssign(heat)
        })
    })

    // Apply velocity
    aPosition.addAssign(aVelocity)

    // Velocity damping
    aVelocity.mulAssign(generalDamping.mul(clampedDeltaTime).oneMinus())

    If(
        aPosition.y.lessThan(floorLevel)
        .and(gravityDirection.equal(float(1))),
        () =>
        {
            aPosition.y.assign(floorLevel)
            aVelocity.mulAssign(vec3(1, -0.8, 1))
            aHeat.addAssign(length(aVelocity).mul(aVelocity.length().step(.1)))
        }
    )
    // Heat damping
    aHeat.mulAssign(heatDamping.mul(clampedDeltaTime).oneMinus())
})().compute(count.value)

// Geometry
const geometry = new THREE.IcosahedronGeometry(1, 2)

// Material
const material = new THREE.MeshLambertNodeMaterial({ color: 0xffffff })

// Position
material.positionNode = Fn(() =>
{
    // Scale
    positionLocal.mulAssign(radius)

    // Translate
    positionLocal.addAssign(positionsBuffer.element(instanceIndex))

    return positionLocal
})()


// Emissive
const heat = heatBuffer.element(instanceIndex)
material.emissiveNode = emissiveColor.mul(heat)

// Mesh
const mesh = new THREE.Mesh(geometry, material)
mesh.castShadow = true
mesh.receiveShadow = true
mesh.frustumCulled = false
mesh.count = count.value
scene.add(mesh)

// Debug

const spheresGui = renderer.inspector.createParameters('Spheres')
const spheresSettings = {
    quantity: initialPreset
}

spheresGui
    .add(spheresSettings, 'quantity', Object.keys(particlePresets))
    .name('Spheres count')
    .onChange((value) =>
    {
        localStorage.setItem('particleQuantity', value)
        window.location.reload()
    })
spheresGui.add(gravityStrength, 'value', 0, 1, 0.001).name('gravityStrength')
spheresGui.add(impactDamping, 'value', 0, 1, 0.001).name('impactDamping')
spheresGui.add(generalDamping, 'value', 0, 1, 0.01).name('generalDamping')
spheresGui.add(heatDamping, 'value', 0, 10, 0.1).name('heatDamping')
spheresGui.add(heatImpactStrength, 'value', 0, 100, 0.1).name('heatImpactStrength')
spheresGui.addColor(emissiveColor, 'value').name('emissiveColor')
const radiusController = spheresGui
    .add(radius, 'value', 0.001, 0.5, 0.001)
    .name('radius')
const fallOnFloorButton = spheresGui
    .addButton({
        fallOnFloor: () =>
        {
            gravityDirection.value = gravityDirection.value === 0 ? 1 : 0

            if (gravityDirection.value === 1)
            {
                floorLevel.value = -10 * radius.value * 20
            }

            fallOnFloorButton.name(
                gravityDirection.value === 1
                    ? 'Fall to the center [SPACE]'
                    : 'Fall on the floor [SPACE]'
            )
        }
    }, 'fallOnFloor')
    .name('Fall on the floor [SPACE]')

const cursorSettings = {
    enabled: false
}
const cursorGui = renderer.inspector.createParameters('Cursor')
cursorGui.add(cursorRadius, 'value', 0, 10, 0.001).name('cursorRadius')
cursorGui.add(cursorStrength, 'value', 0, 0.2, 0.001).name('cursorStrength')
cursorGui.add(cursorSettings, 'enabled').name('As attractor').onChange((value) =>
{
    attractor.value = value
    if (value === false)
    {
        attractorPower.value = 1

        attractorPowerController.hide()
        increaseController.hide()
        decreaseController.hide()
    }
    else
    {
        updateAttractorPowerDisplay()
        attractorPowerController.show()
        increaseController.show()
        decreaseController.show()
    }
})
const attractorPowerSettings = {
    power: Number(((1000 * attractorPower.value) / count.value * 100).toFixed(2))
}
const attractorPowerController = cursorGui
    .add(attractorPowerSettings, 'power')
    .name("Power (percents)")
attractorPowerController.domElement.querySelector('input').disabled = true
attractorPowerController.hide()
const updateAttractorPowerDisplay = () =>
{
    attractorPower.value = Math.min(
        maxAttractorPower,
        Math.max(0, attractorPower.value)
    )

    attractorPowerSettings.power = Number(
        ((1000 * attractorPower.value) / count.value * 100).toFixed(2)
    )

    attractorPowerController.domElement.querySelector('input').value =
        attractorPowerSettings.power
}
const maxAttractorPower = count.value / 1000
const increaseController = cursorGui.addButton({
    increase: () =>
    {
        attractorPower.value = Math.min(
            maxAttractorPower,
            attractorPower.value + 1
        )

        updateAttractorPowerDisplay()
    }
}, 'increase').name('Strengthen attractor [KEY Z]')

const decreaseController = cursorGui.addButton({
    decrease: () =>
    {
        attractorPower.value = Math.max(0, attractorPower.value - 1)
        updateAttractorPowerDisplay()
    }
}, 'decrease').name('Weaken attractor [KEY X]')
increaseController.hide()
decreaseController.hide()

// Keypad

window.addEventListener('keydown', (event) =>
{
    
    switch (event.code)
    {
        case 'KeyZ':
            attractorPower.value++
            updateAttractorPowerDisplay()
            break

        case 'KeyX':
            attractorPower.value = Math.max(0, attractorPower.value - 1)
            updateAttractorPowerDisplay()
            break

        case 'Space':
            gravityDirection.value = gravityDirection.value === 0 ? 1 : 0
            fallOnFloorButton.name(
            gravityDirection.value === 1 ? 'Fall to the center [SPACE]' : 'Fall on the floor [SPACE]'
            )
            if (gravityDirection.value === 1)
            {
                floorLevel.value = -10 * radius.value * 20
            }

            break
    }
})

    

/**
 * Animate
 */

const timer = new THREE.Timer()
const plane = new THREE.Plane()
const intersect = new THREE.Vector3()

const tick = () =>
{
    // Update controls
    timer.update()
    const deltaTime = Math.min(1 / 30, timer.getDelta())
    controls.update(deltaTime)
    
    // Cursor + Raycaster
    raycaster.setFromCamera(cursor, camera)
    plane.normal.copy(camera.position).normalize()
    plane.constant = 0

    if (gravityDirection.value === 1)
    {
        plane.normal.set(0, 1, 0)
        plane.constant = -floorLevel.value
    }

    const intersection = raycaster.ray.intersectPlane(plane, intersect)

    if (intersection)
    {
        cursorVelocity.value.copy(intersection).sub(cursorPosition.value)
        cursorPosition.value.copy(intersection)
    }

    // Computes
    renderer.compute(updateCompute)

    // Render
    renderPipeline.render()
}

renderer.setAnimationLoop(tick)
