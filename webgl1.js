/// <reference lib="dom" />
main();

function main() {
    /** @type {HTMLCanvasElement} */
    const canvas = document.querySelector("#gl-canvas");

    // Load the imageageto full screen size
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight - 50; // Estimate for buttons height


    /** @type {WebGLRenderingContext} */
    const gl = canvas.getContext("webgl");
    if (gl === null) {
        alert("Unable to initialize WebGL. Your browser or machine may not support it.");
        return;
    }

    // Animation variables
    let isCollapsed = true; // Start collapsed
    let animating = false;
    let animT = 1.0; // Start at collapsed
    let direction = 1; // 1 for collapse, -1 for expand
    const animSpeed = 0.015; // Adjust for animation speed
    // Global (screen/NDC) collapse target (where image collapses to after translation)
    let targetX = 0.0;
    let targetY = -1.0;
    // Local target (pre-translation space) used for interpolation so translation does not shift origin
    let localTargetX = 0.0;
    let localTargetY = -1.0;
    let closeIconX = 0;
    let closeIconY = 0;

    // Grid size
    const gridSize = 128;
    const numVertices = gridSize * gridSize;

    // Calculate coordinate ranges for 1920x1080 image size
    const coordWidth = (Math.min(640, canvas.width) / canvas.width) * 2;
    const coordHeight = (Math.min(480, canvas.height) / canvas.height) * 2;
    // Generate positions and texCoords for the grid
    const initialPositions = [];
    for (let j = 0; j < gridSize; j++) {
        for (let i = 0; i < gridSize; i++) {
            const x = (i / (gridSize - 1) - 0.5) * coordWidth;
            const y = (j / (gridSize - 1) - 0.5) * coordHeight;
            const u = i / (gridSize - 1);
            const v = 1 - j / (gridSize - 1);
            initialPositions.push(x, y, u, v);
        }
    }

    // Generate indices for triangles
    const indices = [];
    for (let j = 0; j < gridSize - 1; j++) {
        for (let i = 0; i < gridSize - 1; i++) {
            const topLeft = j * gridSize + i;
            const topRight = topLeft + 1;
            const bottomLeft = (j + 1) * gridSize + i;
            const bottomRight = bottomLeft + 1;
            // First triangle
            indices.push(topLeft, bottomLeft, topRight);
            // Second triangle
            indices.push(topRight, bottomLeft, bottomRight);
        }

    }


    // Vertex shader program
    const vsSource = `
        attribute vec2 a_position;
        attribute vec2 a_texCoord;
        varying vec2 v_texCoord;
        void main() {
            gl_Position = vec4(a_position, 0.0, 1.0);
            v_texCoord = a_texCoord;
        }
    `;

    // Fragment shader program
    const fsSource = `
        precision mediump float;
        uniform sampler2D u_texture;
        varying vec2 v_texCoord;
        void main() {
            gl_FragColor = texture2D(u_texture, v_texCoord);
        }
    `;

    // Initialize shader program
    const shaderProgram = initShaderProgram(gl, vsSource, fsSource);
    if (!shaderProgram) {
        return;
    }

    // Get attribute locations
    const positionLocation = gl.getAttribLocation(shaderProgram, 'a_position');
    const texCoordLocation = gl.getAttribLocation(shaderProgram, 'a_texCoord');
    const textureLocation = gl.getUniformLocation(shaderProgram, 'u_texture');

    // Optional pixel-based positioning (top-left) ONLY (user requested removal of generic translation control)
    let translationX = 0.0; // internal, derived from imageLeftPx/imageTopPx
    let translationY = 0.0;
    // Publicly controlled variables (edit via setImageTopLeftPixels)
    let imageLeftPx = null;  // pixels from canvas left to image left edge
    let imageTopPx = null;   // pixels from canvas top to image top edge

    function updateTranslationFromTopLeft() {
        if (imageLeftPx === null || imageTopPx === null) return; // not set yet
        // Current mesh spans [-coordWidth/2, +coordWidth/2] horizontally and [-coordHeight/2, +coordHeight/2] vertically before translation.
        const leftEdgeNDC = (imageLeftPx / canvas.width) * 2 - 1; // pixel x -> NDC
        const topEdgeNDC = 1 - (imageTopPx / canvas.height) * 2;  // pixel y -> NDC (y=0 -> +1)
        translationX = leftEdgeNDC + coordWidth / 2;  // shift so mesh's left edge aligns
        translationY = topEdgeNDC + coordHeight / 2;  // shift so mesh's top edge aligns
    }

    function setImageTopLeftPixels(leftPx, topPx) {
        imageLeftPx = leftPx;
        imageTopPx = topPx;
        updateTranslationFromTopLeft();
    }
    window.setImageTopLeftPixels = setImageTopLeftPixels;

    // Removed center/arrow key translation features; only top-left pixel placement remains.

    // Create buffer
    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);

    // Create index buffer
    const indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

    // Easing function: quadratic ease in
    function easeIn(t) {
        return t * t;
    }

    // Canvas click for collapse near the close icon (top right of image)
    canvas.addEventListener('click', (event) => {
        const rect = canvas.getBoundingClientRect();
        const mouseX = event.clientX - rect.left;
        const mouseY = event.clientY - rect.top;
        if (!animating && !isCollapsed && Math.abs(mouseX - closeIconX) < 25 && Math.abs(mouseY - closeIconY) < 25) {
            animating = true;
            direction = 1;
            animT = 0.0;
        }
    });

    // Add click listeners for squares to expand from their position
    const square1 = document.querySelector("#square1");
    const square2 = document.querySelector("#square2");
    const square3 = document.querySelector("#square3");
    const square4 = document.querySelector("#square4");
    function addSquareListener(square) {
        if (square) {
            square.addEventListener('click', () => {
                if (!animating && isCollapsed) {
                    const rect = square.getBoundingClientRect();
                    const canvasRect = canvas.getBoundingClientRect();
                    const centerX = rect.left + rect.width / 2 - canvasRect.left;
                    const centerY = rect.top + rect.height / 2 - canvasRect.top;
                    targetX = (centerX / canvas.width) * 2 - 1; // global NDC
                    targetY = - ((centerY / canvas.height) * 2 - 1);
                    // Convert to local (pre-translation) space for interpolation
                    updateTranslationFromTopLeft(); // ensure current translation derived
                    localTargetX = targetX - translationX;
                    localTargetY = targetY - translationY;
                    animating = true;
                    direction = -1; // Expand
                    animT = 1.0;
                }
            });
        }
    }
    addSquareListener(square1);
    addSquareListener(square2);
    addSquareListener(square3);
    addSquareListener(square4);

    // Setup close icon
    const closeIcon = document.querySelector("#close-icon");
    closeIcon.style.position = 'absolute';
    closeIcon.style.zIndex = '10';
    closeIcon.style.opacity = '0';
    closeIcon.style.transition = 'opacity 0.5s ease';
    closeIcon.style.cursor = 'pointer';
    closeIcon.addEventListener('click', () => {
        if (!animating && !isCollapsed) {
            animating = true;
            direction = 1;
            animT = 0.0;
        }
    });

    // Position the squares at corners
    if (square1) square1.style.left = '10px';
    if (square1) square1.style.top = '10px';
    if (square2) square2.style.right = '10px';
    if (square2) square2.style.top = '10px';
    if (square3) square3.style.left = '10px';
    if (square3) square3.style.bottom = '10px';
    if (square4) square4.style.right = '10px';
    if (square4) square4.style.bottom = '10px';

    // Load the image
    let textureLoaded = false;
    let texture;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
        texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        textureLoaded = true;

        // Adjust texture coordinates for cover fit
        const imgAspect = image.width / image.height;
        const quadAspect = coordWidth / coordHeight; // Actual quad aspect ratio
        let uMin = 0, uMax = 1, vMin = 0, vMax = 1;
        if (imgAspect > quadAspect) {
            // Image is wider, crop left/right
            const scale = imgAspect / quadAspect;
            uMin = 0.5 - 0.5 / scale;
            uMax = 0.5 + 0.5 / scale;
        } else {
            // Image is taller, crop top/bottom
            const scale = quadAspect / imgAspect;
            vMin = 0.5 - 0.5 / scale;
            vMax = 0.5 + 0.5 / scale;
        }
        // Adjust UVs in initialPositions
        for (let i = 2; i < initialPositions.length; i += 4) {
            initialPositions[i] = uMin + (uMax - uMin) * initialPositions[i];
            initialPositions[i + 1] = vMin + (vMax - vMin) * initialPositions[i + 1];
        }
    };
    image.src = "https://static-cse.canva.com/blob/1723384/tools-feature_hd-photo-converter_promo-showcase_01-AFTER.jpg";

    function render() {
        gl.viewport(0, 0, canvas.width, canvas.height);

        gl.useProgram(shaderProgram);
        // Update translation from top-left each frame (handles resize)
        updateTranslationFromTopLeft();

        // Enable attributes
        gl.enableVertexAttribArray(positionLocation);
        gl.enableVertexAttribArray(texCoordLocation);
        gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);

        // Update positions based on animation
        let positions = [];
        for (let i = 0; i < initialPositions.length; i += 4) {
            const x = initialPositions[i];
            const y = initialPositions[i + 1];
            const u = initialPositions[i + 2];
            const v = initialPositions[i + 3];

            let speedMultiplier = 1.0;
            let yt = y + 1;
            let inc = (Math.pow(Math.cos((Math.PI * yt) / 4), 2)) * 0.5
            speedMultiplier = 1 + inc;
            const t = Math.min(easeIn(animT * speedMultiplier), 1.0);
            // Interpolate toward local target (pre-translation)
            const newX = x + (localTargetX - x) * t + translationX;
            const newY = y + (localTargetY - y) * t + translationY;
            positions.push(newX, newY, u, v);
        }

        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
        gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 16, 0);
        gl.vertexAttribPointer(texCoordLocation, 2, gl.FLOAT, false, 16, 8);

        // Update close icon position
        const trIndex = ((gridSize - 1) * gridSize + (gridSize - 1)) * 4;
        const trX = positions[trIndex];
        const trY = positions[trIndex + 1];
        closeIconX = (trX + 1) * 0.5 * canvas.width;
        closeIconY = (1 - trY) * 0.5 * canvas.height;

        // Set texture
        if (textureLoaded) {
            gl.uniform1i(textureLocation, 0);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texture);
        }

        // Draw the quad
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
        gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);

        // Update animation
        if (animating) {
            animT += direction * animSpeed;
            if (direction === 1 && animT >= 1.0) {
                animT = 1.0;
                animating = false;
                isCollapsed = true;
            } else if (direction === -1 && animT <= 0.0) {
                animT = 0.0;
                animating = false;
                isCollapsed = false;
            }
        }

        requestAnimationFrame(render);
    }

    render();
}

//
// Initialize a shader program
//
function initShaderProgram(gl, vsSource, fsSource) {
    const vertexShader = loadShader(gl, gl.VERTEX_SHADER, vsSource);
    const fragmentShader = loadShader(gl, gl.FRAGMENT_SHADER, fsSource);

    // Create the shader program
    const shaderProgram = gl.createProgram();
    gl.attachShader(shaderProgram, vertexShader);
    gl.attachShader(shaderProgram, fragmentShader);
    gl.linkProgram(shaderProgram);

    // If creating the shader program failed, alert
    if (!gl.getProgramParameter(shaderProgram, gl.LINK_STATUS)) {
        alert('Unable to initialize the shader program: ' + gl.getProgramInfoLog(shaderProgram));
        return null;
    }

    return shaderProgram;
}

//
// Creates a shader of the given type, uploads the source and compiles it.
//
function loadShader(gl, type, source) {
    const shader = gl.createShader(type);

    // Send the source to the shader object
    gl.shaderSource(shader, source);

    // Compile the shader program
    gl.compileShader(shader);

    // See if it compiled successfully
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        alert('An error occurred compiling the shaders: ' + gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
    }

    return shader;
}