-- ╔══════════════════════════════════════════════════════════════════╗
-- ║                    BLIP CREATOR - CLIENT                           ║
-- ╚══════════════════════════════════════════════════════════════════╝

local activeBlips = {}   -- [id] = blip handle
local blipStore   = {}   -- [id] = data (mirror of server)
local isAdmin     = false
local isOpen      = false
local previewBlip = nil

-- ── Helpers ─────────────────────────────────────────────────────────
local function Notify(msg, kind)
    -- Simple native notification; swap for your framework's notify if desired.
    SetNotificationTextEntry('STRING')
    AddTextComponentSubstringPlayerName(msg)
    DrawNotification(false, true)
end

RegisterNetEvent('blip_creator:notify', function(msg, kind)
    Notify(msg, kind)
end)

-- ── World blip rendering ────────────────────────────────────────────
local function ClearAllBlips()
    for id, handle in pairs(activeBlips) do
        if DoesBlipExist(handle) then RemoveBlip(handle) end
    end
    activeBlips = {}
end

local function CreateWorldBlip(data)
    local b = AddBlipForCoord(data.coords.x + 0.0, data.coords.y + 0.0, data.coords.z + 0.0)
    SetBlipSprite(b, data.sprite or 1)
    SetBlipColour(b, data.color or 0)
    SetBlipScale(b, (data.scale or 0.8) + 0.0)
    SetBlipAsShortRange(b, data.shortRange and true or false)
    BeginTextCommandSetBlipName('STRING')
    AddTextComponentSubstringPlayerName(data.label or 'Blip')
    EndTextCommandSetBlipName(b)
    return b
end

local function RenderAll()
    ClearAllBlips()
    for id, data in pairs(blipStore) do
        activeBlips[id] = CreateWorldBlip(data)
    end
end

RegisterNetEvent('blip_creator:sync', function(blips)
    blipStore = blips or {}
    RenderAll()
    -- keep the panel list fresh if it is open
    if isOpen then
        SendNUIMessage({ action = 'setBlips', blips = blipStore })
    end
end)

RegisterNetEvent('blip_creator:setAdmin', function(state)
    isAdmin = state and true or false
    if isOpen then
        SendNUIMessage({ action = 'setAdmin', isAdmin = isAdmin })
    end
end)

-- ── City blips: hide blips made by GTA or other scripts ────────────
-- The server stores a rule per hidden blip (icon + spot). Every few seconds
-- each player hides matching blips on their own map with SetBlipDisplay(0).
-- Other scripts are never edited; their original display is restored on
-- "Show again" or when this resource stops.
local hiddenList    = {}   -- [id] = { sprite, color, coords, street } (mirror of server)
local hiddenHandles = {}   -- [blip handle] = original display value

local function OwnBlipSet()
    local own = {}
    for _, h in pairs(activeBlips) do own[h] = true end
    if previewBlip then own[previewBlip] = true end
    local main = GetMainPlayerBlipId()
    if main and main ~= 0 then own[main] = true end
    return own
end

-- Coord-style blips only: blips that follow a car, ped or object move around,
-- so they can't be matched by spot.
local function IsMovingBlip(blip)
    local t = GetBlipInfoIdType(blip)
    return t == 1 or t == 2 or t == 3
end

local function MatchHidden(sprite, coords)
    local r = Config.HideMatchRadius or 5.0
    for id, h in pairs(hiddenList) do
        if h.sprite == sprite then
            local dx, dy = h.coords.x - coords.x, h.coords.y - coords.y
            if dx * dx + dy * dy <= r * r then return id end
        end
    end
    return nil
end

local function ApplyHidden()
    local sprites = {}
    for _, h in pairs(hiddenList) do sprites[h.sprite] = true end
    local own, still = OwnBlipSet(), {}

    for sprite in pairs(sprites) do
        local blip = GetFirstBlipInfoId(sprite)
        while DoesBlipExist(blip) do
            if not own[blip] and not IsMovingBlip(blip) and MatchHidden(sprite, GetBlipInfoIdCoord(blip)) then
                if hiddenHandles[blip] == nil then
                    local display = GetBlipInfoIdDisplay(blip)
                    hiddenHandles[blip] = (display and display > 0) and display or 2
                end
                if GetBlipInfoIdDisplay(blip) ~= 0 then SetBlipDisplay(blip, 0) end
                still[blip] = true
            end
            blip = GetNextBlipInfoId(sprite)
        end
    end

    -- Blips that are no longer on the hidden list get their display back.
    for blip, display in pairs(hiddenHandles) do
        if not still[blip] then
            if DoesBlipExist(blip) then SetBlipDisplay(blip, display) end
            hiddenHandles[blip] = nil
        end
    end
end

local function RestoreAllHidden()
    for blip, display in pairs(hiddenHandles) do
        if DoesBlipExist(blip) then SetBlipDisplay(blip, display) end
    end
    hiddenHandles = {}
end

RegisterNetEvent('blip_creator:syncHidden', function(list)
    hiddenList = type(list) == 'table' and list or {}
    ApplyHidden()
    if isOpen then
        SendNUIMessage({ action = 'setHidden', hidden = hiddenList })
    end
end)

-- Other scripts may make their blip again (job change, restart): re-check.
CreateThread(function()
    while true do
        if next(hiddenList) or next(hiddenHandles) then ApplyHidden() end
        Wait(Config.HideRecheckMs or 3000)
    end
end)

local function StreetLabel(c)
    local s1 = GetStreetNameAtCoord(c.x, c.y, c.z)
    local street = s1 and s1 ~= 0 and GetStreetNameFromHashKey(s1) or ''
    local zone = GetLabelText(GetNameOfZone(c.x, c.y, c.z))
    if zone == 'NULL' then zone = '' end
    if street ~= '' and zone ~= '' then return street .. ', ' .. zone end
    return street ~= '' and street or zone
end

-- Every coord blip on the map right now (except ours), nearest first.
local function ScanCityBlips()
    local own, list = OwnBlipSet(), {}
    local me = GetEntityCoords(PlayerPedId())
    for sprite = 0, (Config.ScanMaxSprite or 1000) do
        if sprite ~= 8 then -- 8 = the player's waypoint
            local blip = GetFirstBlipInfoId(sprite)
            while DoesBlipExist(blip) do
                if not own[blip] and not IsMovingBlip(blip) then
                    local c = GetBlipInfoIdCoord(blip)
                    if not MatchHidden(sprite, c) then
                        list[#list + 1] = {
                            sprite = sprite,
                            color  = GetBlipColour(blip),
                            coords = { x = c.x, y = c.y, z = c.z },
                            dist   = math.floor(#(me - c)),
                        }
                    end
                end
                blip = GetNextBlipInfoId(sprite)
            end
        end
    end
    table.sort(list, function(a, b) return a.dist < b.dist end)
    local limit = 400
    while #list > limit do list[#list] = nil end
    for _, item in ipairs(list) do item.street = StreetLabel(item.coords) end
    return list
end

-- ── Live preview blip ───────────────────────────────────────────────
local function RemovePreview()
    if previewBlip and DoesBlipExist(previewBlip) then RemoveBlip(previewBlip) end
    previewBlip = nil
end

local function UpdatePreview(data)
    RemovePreview()
    if not data or not data.coords then return end
    previewBlip = CreateWorldBlip(data)
    SetBlipFlashes(previewBlip, true)   -- make the preview obvious in-world
end

-- ── Open / Close panel ──────────────────────────────────────────────
local function OpenPanel()
    if isOpen then return end
    isOpen = true
    SetNuiFocus(true, true)
    local ped = PlayerPedId()
    local c   = GetEntityCoords(ped)
    SendNUIMessage({
        action   = 'open',
        isAdmin  = isAdmin,
        blips    = blipStore,
        hidden   = hiddenList,
        position = { x = c.x, y = c.y, z = c.z },
        config   = {
            defaultSprite = Config.DefaultSprite,
            defaultColor  = Config.DefaultColor,
            defaultScale  = Config.DefaultScale,
            maxLabel      = Config.MaxLabelLength,
            title         = Config.Locale.panel_title,
            subtitle      = Config.Locale.panel_subtitle,
        },
    })
end

local function ClosePanel()
    isOpen = false
    SetNuiFocus(false, false)
    RemovePreview()
    SendNUIMessage({ action = 'close' })
end

-- ── Command + Keybind ───────────────────────────────────────────────
-- Ask the server fresh each time (handles framework loading after this resource).
RegisterCommand(Config.Command, function()
    TriggerServerEvent('blip_creator:checkOpen')
end, false)

RegisterNetEvent('blip_creator:openResult', function(allowed, blips, hidden)
    isAdmin = allowed and true or false
    if blips then blipStore = blips; RenderAll() end
    if type(hidden) == 'table' then hiddenList = hidden; ApplyHidden() end
    if allowed then
        OpenPanel()
    else
        Notify(Config.Locale.no_permission, 'error')
    end
end)

if Config.UseKeybind then
    RegisterKeyMapping(Config.Command, 'Open Blip Creator', 'keyboard', Config.OpenKey)
end

-- ── NUI callbacks ───────────────────────────────────────────────────
RegisterNUICallback('close', function(_, cb)
    ClosePanel()
    cb('ok')
end)

RegisterNUICallback('getMyPosition', function(_, cb)
    local c = GetEntityCoords(PlayerPedId())
    cb({ x = c.x, y = c.y, z = c.z })
end)

RegisterNUICallback('getWaypoint', function(_, cb)
    local wp = GetFirstBlipInfoId(8)
    if DoesBlipExist(wp) then
        local coords = GetBlipInfoIdCoord(wp)
        -- waypoint has no Z; probe the ground, fall back to player Z
        local pz = GetEntityCoords(PlayerPedId()).z
        local found, groundZ = GetGroundZFor_3dCoord(coords.x, coords.y, pz + 100.0, false)
        cb({ x = coords.x, y = coords.y, z = found and groundZ or pz, ok = true })
    else
        cb({ ok = false })
    end
end)

RegisterNUICallback('preview', function(data, cb)
    UpdatePreview(data)
    cb('ok')
end)

RegisterNUICallback('clearPreview', function(_, cb)
    RemovePreview()
    cb('ok')
end)

RegisterNUICallback('create', function(data, cb)
    TriggerServerEvent('blip_creator:create', data)
    cb('ok')
end)

RegisterNUICallback('update', function(data, cb)
    TriggerServerEvent('blip_creator:update', data.id, data.blip)
    cb('ok')
end)

RegisterNUICallback('delete', function(data, cb)
    TriggerServerEvent('blip_creator:delete', data.id)
    cb('ok')
end)

RegisterNUICallback('teleport', function(data, cb)
    if not data.coords then return cb('ok') end
    local ped = PlayerPedId()
    SetEntityCoords(ped, data.coords.x + 0.0, data.coords.y + 0.0, data.coords.z + 0.0, false, false, false, true)
    cb('ok')
end)

RegisterNUICallback('scanCityBlips', function(_, cb)
    cb({ list = ScanCityBlips() })
end)

RegisterNUICallback('hideCity', function(data, cb)
    TriggerServerEvent('blip_creator:hideCity', data)
    cb('ok')
end)

RegisterNUICallback('unhideCity', function(data, cb)
    TriggerServerEvent('blip_creator:unhideCity', data.id)
    cb('ok')
end)

RegisterNUICallback('setWaypoint', function(data, cb)
    if data and data.coords then
        SetNewWaypoint(data.coords.x + 0.0, data.coords.y + 0.0)
        Notify(Config.Locale.waypoint_set or 'Waypoint set.', 'success')
    end
    cb('ok')
end)

-- ── Automation hooks (used by test / video tools) ───────────────────
-- They only read state or drive this player's own menu. Every change
-- still goes through the server events above, which check admin rights.
exports('IsOpen', function() return isOpen end)
exports('Open', function() TriggerServerEvent('blip_creator:checkOpen') end)
exports('Close', function() if isOpen then ClosePanel() end end)
exports('GetBlips', function() return blipStore end)
exports('GetHidden', function() return hiddenList end)
exports('ScanCityBlips', function() return ScanCityBlips() end)
exports('HasPreview', function() return previewBlip ~= nil and DoesBlipExist(previewBlip) end)
exports('HasWorldBlip', function(id)
    local h = activeBlips[id] or activeBlips[tostring(id)]
    return h ~= nil and DoesBlipExist(h)
end)
-- Demo: animate the open menu (type a label, pick a sprite, click Hide...).
exports('Demo', function(op, data)
    if not isOpen then return false end
    SendNUIMessage({ action = 'demo', op = op, data = data or {} })
    return true
end)
-- Demo: menu stays on screen but gives the mouse back (no cursor in videos).
exports('DemoFocus', function(on)
    if isOpen then SetNuiFocus(on and true or false, on and true or false) end
end)

-- ── Boot: ask the server for the current blip set ──────────────────
CreateThread(function()
    while not NetworkIsSessionStarted() do Wait(250) end
    Wait(1000)
    TriggerServerEvent('blip_creator:requestSync')
end)

AddEventHandler('onResourceStop', function(res)
    if res ~= GetCurrentResourceName() then return end
    ClearAllBlips()
    RemovePreview()
    RestoreAllHidden()
    if isOpen then SetNuiFocus(false, false) end
end)
