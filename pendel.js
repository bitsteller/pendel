// This script shows the next train from the selected location in a widget on your Home screen.

/*
lib.js
*/
var apiKey = 'c195e88db6424433beaca217c7a0aa24'
var url = 'https://api.trafikinfo.trafikverket.se/v2/data.json'

async function sendAPIRequest(query) {
    var request = new Request(url)
    request.headers = {"Content-Type": 'application/xml'}

    var requestBody = `
    <REQUEST>
      <LOGIN authenticationkey='c195e88db6424433beaca217c7a0aa24' />
      ${query}
    </REQUEST>
    `
    request.method = 'POST'
    request.body = requestBody

    return await request.loadString()
}

function shortenString(str, limit) {
    if (str.length <= limit) {
        return str;
    }
    
    // Reserve space for "..."
    var truncateLimit = limit - 3;
    
    // Try to find the last non-alphabetic character (word separator) before the limit
    var lastSeparator = -1;
    for (var i = truncateLimit - 1; i >= 0; i--) {
        var char = str.charAt(i);
        if (!/[a-zA-Z]/.test(char)) {
            lastSeparator = i;
            break;
        }
    }
    
    // If we found a separator and it's not too far from the limit (within reasonable distance)
    if (lastSeparator > 0 && lastSeparator > truncateLimit * 0.5) {
        return str.substring(0, lastSeparator) + "...";
    }
    
    // Check if the last word is very long (more than 50% of limit or > 10 chars)
    var nextSeparator = -1;
    for (var i = truncateLimit; i < str.length; i++) {
        var char = str.charAt(i);
        if (!/[a-zA-Z]/.test(char)) {
            nextSeparator = i;
            break;
        }
    }
    var lastWordLength = nextSeparator > 0 ? nextSeparator - truncateLimit : str.length - truncateLimit;
    
    // If the last word is very long, truncate in the middle
    if (lastWordLength > Math.max(limit * 0.5, 10)) {
        return str.substring(0, truncateLimit) + "...";
    }
    
    // Otherwise, truncate at word boundary (use the separator we found, or truncate if no separator)
    if (lastSeparator > 0) {
        return str.substring(0, lastSeparator) + "...";
    }
    
    // Fallback: truncate in the middle if no separator found
    return str.substring(0, truncateLimit) + "...";
}

function getNextTrainQuery(from, direction) {
    var query = `
        <QUERY objecttype="TrainAnnouncement" namespace="rail.trafficinfo" schemaversion="2.0">
            <FILTER>
                <AND>
                <EXISTS name="TimeAtLocation" value="false" /> <!-- Train not departed yet -->
                <GT name="AdvertisedTimeAtLocation" value="$dateadd(-3:00:00)" />
                <LT name="AdvertisedTimeAtLocation" value="$dateadd(3:00:00)" />
                <OR>
                    <GT name="AdvertisedTimeAtLocation" value="$dateadd(0:00:00)" />
                    <GT name="EstimatedTimeAtLocation" value="$dateadd(0:00:00)" />
                    <AND>
                        <ELEMENTMATCH>
                            <EQ name="Deviation.Code" value="ANA088" /> <!--invänta tid-->
                        </ELEMENTMATCH>
                        <GT name="AdvertisedTimeAtLocation" value="$dateadd(-1:00:00)" />
                    </AND>
                    <AND>
                        <ELEMENTMATCH>
                            <EQ name="Deviation.Code" value="ANA007" /> <!--buss ersätter-->
                        </ELEMENTMATCH>
                        <GT name="AdvertisedTimeAtLocation" value="$dateadd(-0:05:00)" />
                    </AND>
                </OR>
                <EQ name="LocationSignature" value="${from}" />
                <EQ name="ActivityType" value="Avgang" />
                <OR>
                    <ELEMENTMATCH>
                    <EQ name="ToLocation.LocationName" value="${direction}" />
                    </ELEMENTMATCH>
                    <ELEMENTMATCH>
                    <EQ name="ViaToLocation.LocationName" value="${direction}" />
                    </ELEMENTMATCH>
                </OR>
                </AND>
            </FILTER>
            <INCLUDE>LocationSignature</INCLUDE>
            <INCLUDE>ToLocation</INCLUDE>
            <INCLUDE>AdvertisedTimeAtLocation</INCLUDE>
            <INCLUDE>EstimatedTimeAtLocation</INCLUDE>
            <INCLUDE>EstimatedTimeIsPreliminary</INCLUDE>
            <INCLUDE>AdvertisedTrainIdent</INCLUDE>
            <INCLUDE>ProductInformation</INCLUDE>
            <INCLUDE>Canceled</INCLUDE>
            <INCLUDE>Deviation</INCLUDE>
            <INCLUDE>TrackAtLocation</INCLUDE>
            <INCLUDE>WebLink</INCLUDE>
        </QUERY>
    `
    return query
}


function getStationNamesQuery(locationSignatures) {
    locationSignatures = locationSignatures.join(", ");
    var query = `
        <QUERY objecttype="TrainStation" namespace="rail.infrastructure" schemaversion="1.5">
            <FILTER>
                <IN name="LocationSignature" value="${locationSignatures}" />
            </FILTER>
            <INCLUDE>LocationSignature</INCLUDE>
            <INCLUDE>AdvertisedLocationName</INCLUDE>
        </QUERY>
    `
    return query
}


function getTrafficInfoQuery(locationSignature1, locationSignature2) {
    var query = `
        <QUERY objecttype="OperativeEvent" namespace="ols.open" schemaversion="1" orderby="TrafficImpact.PublicMessage.StartDateTime desc" limit="5">
            <FILTER>
            <AND>
                <EQ name="EventState" value="1" />
                <IN name="EventTrafficType" value="0,2" />
                <EQ name="Deleted" value="false" />
                <EXISTS name="TrafficImpact.PublicMessage" value="True" />
                <LTE name="TrafficImpact.PublicMessage.StartDateTime" value="$now" />
                <GTE name="TrafficImpact.PublicMessage.EndDateTime" value="$now"/>
                <AND>
                  <EQ name="TrafficImpact.SelectedSection.SectionLocation.Signature" value="${locationSignature1}"/>
                  <EQ name="TrafficImpact.SelectedSection.SectionLocation.Signature" value="${locationSignature2}"/>
                </AND>
            </AND>
            </FILTER>
            <INCLUDE>TrafficImpact.PublicMessage</INCLUDE>
            <INCLUDE>StartDateTime</INCLUDE>
        </QUERY>
    `
    return query
}

// Schedule param parsing (widget parametrization)
// Swedish weekday abbreviations -> JS getDay() (0=Sun .. 6=Sat)
var DAY_ABBREV_TO_NUM = { "Sön": 0, "Mån": 1, "Tis": 2, "Ons": 3, "Tor": 4, "Fre": 5, "Lör": 6 };

function parseTimePart(str) {
    if (typeof str !== "string" || !str.trim()) return null;
    str = str.trim();
    var parts = str.split(":");
    var hour = parseInt(parts[0], 10);
    if (isNaN(hour) || hour < 0 || hour > 23) return null;
    var minute = 0;
    if (parts.length >= 2) {
        minute = parseInt(parts[1], 10);
        if (isNaN(minute) || minute < 0 || minute > 59) return null;
    }
    return hour * 60 + minute;
}

function parseDayPart(str) {
    if (typeof str !== "string" || !str.trim()) return null;
    str = str.trim();
    var dash = str.indexOf("-");
    if (dash === -1) {
        var day = DAY_ABBREV_TO_NUM[str];
        if (day === undefined) return null;
        return { type: "single", day: day };
    }
    var startStr = str.substring(0, dash).trim();
    var endStr = str.substring(dash + 1).trim();
    var start = DAY_ABBREV_TO_NUM[startStr];
    var end = DAY_ABBREV_TO_NUM[endStr];
    if (start === undefined || end === undefined) return null;
    return { type: "range", start: start, end: end };
}

function isWeekdayInSpec(dayNum, daySpec) {
    if (daySpec.type === "single") return dayNum === daySpec.day;
    var s = daySpec.start;
    var e = daySpec.end;
    if (s <= e) return dayNum >= s && dayNum <= e;
    return dayNum >= s || dayNum <= e;
}

function parseRoute(routeStr) {
    if (typeof routeStr !== "string" || !routeStr.trim()) return null;
    var parts = routeStr.split(",").map(function (p) { return p.trim(); });
    if (parts.length === 2) {
        var from = parts[0];
        var direction = parts[1];
        if (!from || !direction) return null;
        return { from: from, direction: direction, alwaysActive: true };
    }
    if (parts.length !== 4) return null;
    var daySpec = parseDayPart(parts[0]);
    if (daySpec === null) return null;
    var timeSpec = parts[1];
    var from = parts[2];
    var direction = parts[3];
    if (!from || !direction || !timeSpec) return null;
    var timeParts = timeSpec.split("-").map(function (p) { return p.trim(); });
    if (timeParts.length !== 2) return null;
    var startMinutes = parseTimePart(timeParts[0]);
    var endMinutes = parseTimePart(timeParts[1]);
    if (startMinutes === null || endMinutes === null) return null;
    return {
        daySpec: daySpec,
        timeSpec: timeSpec,
        from: from,
        direction: direction,
        startMinutes: startMinutes,
        endMinutes: endMinutes,
        alwaysActive: false
    };
}

function parseScheduleParam(paramString) {
    if (paramString == null || typeof paramString !== "string") return null;
    if (paramString.indexOf(";") === -1) return null;
    var segments = paramString.split(";").map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
    var routes = [];
    for (var i = 0; i < segments.length; i++) {
        var route = parseRoute(segments[i]);
        if (route !== null) routes.push(route);
    }
    return routes.length > 0 ? routes : null;
}

function isRouteActiveNow(route, date) {
    if (date == null) date = new Date();
    if (route.alwaysActive === true) return true;
    var dayNum = date.getDay();
    if (!isWeekdayInSpec(dayNum, route.daySpec)) return false;
    var minutes = date.getHours() * 60 + date.getMinutes();
    return minutes >= route.startMinutes && minutes < route.endMinutes;
}

function getActiveRoute(routes, date) {
    if (date == null) date = new Date();
    for (var i = 0; i < routes.length; i++) {
        if (isRouteActiveNow(routes[i], date)) return routes[i];
    }
    return null;
}

function getNextRoute(routes, date) {
    if (date == null) date = new Date();
    var scheduledRoutes = routes.filter(function (r) { return r.alwaysActive === false; });
    if (scheduledRoutes.length === 0) return null;
    var now = date.getTime();
    var bestAt = null;
    var bestRoute = null;
    for (var p = 0; p < scheduledRoutes.length; p++) {
        var route = scheduledRoutes[p];
        for (var dayOffset = 0; dayOffset <= 7; dayOffset++) {
            var candidate = new Date(date);
            candidate.setDate(candidate.getDate() + dayOffset);
            candidate.setHours(Math.floor(route.startMinutes / 60), route.startMinutes % 60, 0, 0);
            var dayNum = candidate.getDay();
            if (!isWeekdayInSpec(dayNum, route.daySpec)) continue;
            var candidateTime = candidate.getTime();
            if (candidateTime > now && (bestAt === null || candidateTime < bestAt)) {
                bestAt = candidateTime;
                bestRoute = route;
            }
        }
    }
    if (bestRoute === null || bestAt === null) return null;
    return { route: bestRoute, activeAt: new Date(bestAt) };
}

async function getStationNames(locationSignatures) {
    var response = await sendAPIRequest(getStationNamesQuery(locationSignatures))
    data = JSON.parse(response)

    var stations = {}
    

    if (data.RESPONSE && data.RESPONSE.RESULT && data.RESPONSE.RESULT[0]) {
        data.RESPONSE.RESULT[0].TrainStation.forEach(station => {
            stations[station.LocationSignature] = station.AdvertisedLocationName;
        });
    }

    return stations;
}

async function getTrafficInfo(locationSignature1, locationSignature2) {
    var response = await sendAPIRequest(getTrafficInfoQuery(locationSignature1, locationSignature2))
    data = JSON.parse(response)

    messages = [];

    if (data.RESPONSE && data.RESPONSE.RESULT && data.RESPONSE.RESULT[0]) {
        data.RESPONSE.RESULT[0].OperativeEvent.forEach(event => {
            event.TrafficImpact.forEach(impact => {
                if (impact.PublicMessage.Header) {
                    messages.push(impact.PublicMessage.Header);
                }
            });
        });
    }

    //trim all messages
    messages = messages.map(message => message.trim());

    //keep only unique messages
    messages = messages.filter((message, index, self) =>
        self.indexOf(message) === index
    );

    return messages;
}

async function getData(from, direction, includeNextNextTrain = false) {
    var response = await sendAPIRequest(getNextTrainQuery(from, direction))
    data = JSON.parse(response)

    var trains = [];
    var canceledTrains = [];
    if (data.RESPONSE && data.RESPONSE.RESULT && data.RESPONSE.RESULT[0]) {
        trains = data.RESPONSE.RESULT[0].TrainAnnouncement || [];
        trains.forEach(train => {
            //Deviations
            train.Deviations = [];
            train.ReplacedByBus = false;
            train.TrackChanged = false;
    
            //Deviations and ReplacedByBus
            if ("Deviation" in train) {
                train.Deviation.forEach(deviation => {
                    if (deviation.Code == "ANA007") {
                        train.ReplacedByBus = true;
                        train.Deviations.push("Ersättningsbuss");
                    } else {
                        train.Deviations.push(deviation.Description);
                    }

                    if (deviation.Code == "ANA055") {
                        train.TrackChanged = true;
                    }
                });
            }
    
    
            //ExpectedDepartureTime
            // use estimated time if available and planned otherwise
            if ("EstimatedTimeAtLocation" in train) {
                train.ExpectedDepartureTime = new Date(train.EstimatedTimeAtLocation)
            } else {
                train.ExpectedDepartureTime = new Date(train.AdvertisedTimeAtLocation)
            }
    
            //PlannedDepartureTime
            train.PlannedDepartureTime = new Date(train.AdvertisedTimeAtLocation)
    
            //Product
            if (Array.isArray(train.ProductInformation) && train.ProductInformation.length > 0) {
                train.Product = train.ProductInformation[0].Description;
            } else {
                train.Product = "Tåg";
            }
    
            //Delay
            if ("EstimatedTimeAtLocation" in train && (!train.Canceled || train.ReplacedByBus)) {
                train.Delay = (new Date(train.EstimatedTimeAtLocation) - new Date(train.AdvertisedTimeAtLocation)) / (1000*60);
            } else if (train.Canceled || train.Deviations.includes("Invänta tid")) {
                train.Delay = null;
            } else {
                train.Delay = 0;
            }
    
            //Status
            if (train.Canceled || (train.Deviations.includes("Invänta tid"))) {
                train.Status = "Major deviation";
            } else if (train.Delay > 15) {
                train.Status = "Major deviation";
            } else if (train.Delay > 0 || train.Deviations.length > 0) {
                train.Status = "Minor deviation";
            } else {
                train.Status = "On time";
            }
        });
    
        // List cancelled trains only until planned departure
        canceledTrains = [];
        trains.forEach(train => {
            if (train.Canceled && (train.PlannedDepartureTime - new Date() > 0)) {
                canceledTrains.push(train.AdvertisedTrainIdent);
            }
        });
    
        // Keep only trains that are not cancelled or replaced by bus
        trains = trains.filter(train => {
            return !train.Canceled || (train.ReplacedByBus && (train.ExpectedDepartureTime - new Date() > 0));
        });
    
        // sort by expected departure time
        trains.sort((a, b) => a.ExpectedDepartureTime - b.ExpectedDepartureTime)
    }

    
    var nextTrain = null;
    if (trains.length > 0) {
        nextTrain = trains[0];
        try {
            let stationNames = await getStationNames([nextTrain.LocationSignature, nextTrain.ToLocation[0].LocationName]);
            nextTrain.DepartureStation = stationNames[nextTrain.LocationSignature];
            nextTrain.DestinationStation = stationNames[nextTrain.ToLocation[0].LocationName];
        } catch (error) {
            console.error("Error getting station names: " + error);
        }
    }

    var nextNextTrain = null;
    if (trains.length > 1) {
        nextNextTrain = trains[1];
        try {
            let stationNames = await getStationNames([nextNextTrain.LocationSignature, nextNextTrain.ToLocation[0].LocationName]);
            nextNextTrain.DepartureStation = stationNames[nextNextTrain.LocationSignature];
            nextNextTrain.DestinationStation = stationNames[nextNextTrain.ToLocation[0].LocationName];
        } catch (error) {
            console.error("Error getting station names: " + error);
        }
    }

    // Traffic info
    trafficInfo = [];

    if (canceledTrains.length >= 2) {
        canceledText = "Tåg " + canceledTrains.join(", ") + " inställda";
        trafficInfo.push(canceledText);
    } else if (canceledTrains.length == 1) {
        trafficInfo.push("Tåg " + canceledTrains[0] + " inställt");
    }

    try {
        trafficInfo = trafficInfo.concat(await getTrafficInfo(from, direction));
    } catch (error) {
        console.error("Error getting traffic info: " + error);
    }

    var status = "No departures";
    if (nextTrain != null) {
        status = nextTrain.Status;
    }

    return {
        nextTrain: nextTrain,
        nextNextTrain: nextNextTrain,
        trafficInfo: trafficInfo,
        status: status
    };
}

/*
 Widget code
*/

//Parse parameters from widget
var from = "Nkc";
var direction = "Nr";
var onlyTrafficInfo = false;
var useSchedule = false;
var routes = [];

if (typeof args !== "undefined" && args.widgetParameter != null && args.widgetParameter !== "") {
  var param = args.widgetParameter;
  if (param.indexOf(";") !== -1) {
    routes = parseScheduleParam(param) || [];
    if (routes.length > 0) useSchedule = true;
  }
  if (!useSchedule && param.indexOf(";") === -1) {
    try {
      var params = param.split(",");
      from = params[0].trim();
      direction = params[1].trim();
      if (params.length > 2) {
        onlyTrafficInfo = params[2].trim() == "1";
      }
    } catch (error) {
      console.error("Error parsing parameters: " + error);
    }
  }
}

if (!useSchedule && (typeof args === "undefined" || args.widgetParameter == null || args.widgetParameter == "")) {
  //DEBUG: from Nr to Nk if clock is between 0:00 and 12:00 and from Nk to Nr if clock is between 12:00 and 24:00
  if (new Date().getHours() >= 0 && new Date().getHours() < 12) {
    from = "Nr";
    direction = "Nkc";
  } else {
    from = "Nkc";
    direction = "Nr";
  }
}

var widget = null;
try {
  if (useSchedule) {
    var activeRoute = getActiveRoute(routes);
    if (activeRoute !== null) {
      var data = await getData(activeRoute.from, activeRoute.direction, ["large", "extraLarge"].includes(config.widgetFamily));
      if (data.nextTrain != null) {
        widget = await createNextTrainWidget(data);
      } else {
        widget = createNoDeparturesWidget(data);
      }
    } else {
      var next = getNextRoute(routes);
      if (next !== null) {
        var trafficInfo = await getTrafficInfo(next.route.from, next.route.direction);
        widget = createTrafficInfoWidget(trafficInfo);
        widget.refreshAfterDate = next.activeAt;
      } else {
        var fallbackRoute = routes[0];
        var fallbackTraffic = fallbackRoute ? await getTrafficInfo(fallbackRoute.from, fallbackRoute.direction) : [];
        widget = createTrafficInfoWidget(fallbackTraffic);
      }
    }
  } else {
    widget = await createWidget(from, direction, onlyTrafficInfo);
  }
  if (!config.runsInWidget) {
    await widget.presentMedium();
  }
} catch (error) {
  console.error("Error getting next train: " + error);
  widget = createErrorWidget(error);
}

Script.setWidget(widget)
Script.complete()


function getColor(name, theme = "") {
  if (theme == "Major deviation") {
    if (name == "bg") {
      return new Color("#e00000");
    } else if (name == "fg") {
      return new Color("#d0d0d0");
    } else if (name == "alert") {
      return Color.white();
    }
  } else if (theme == "Minor deviation") {
    if (name == "bg") {
      return new Color("#004cb5");
    } else if (name == "fg") {
      return Color.white();
    } else if (name == "alert") {
      return new Color("#e00000");
    }
  } else if (theme == "No departures") {
    if (name == "bg") {
      return new Color("#505050");
    } else if (name == "fg") {
      return Color.white();
    } else if (name == "alert") {
      return new Color("#e00000");
    }
  } else {
    if (name == "bg") {
      return new Color("#00204C");
    } else if (name == "fg") {
      return Color.white();
    } else if (name == "alert") {
      return new Color("#e00000");
    }
  }
  return Color.white();
}

async function createWidget(from, direction, onlyTrafficInfo = false) {
  let data = await getData(from, direction, ["large", "extraLarge"].includes(config.widgetFamily));
  let w;
  if (onlyTrafficInfo) {
    w = createTrafficInfoWidget(data.trafficInfo);
  } else {
    if (data.status == "No departures") {
      w = createNoDeparturesWidget(data);
    } else {
      w = await createNextTrainWidget(data);
    }
  }
  return w;
}


function createErrorWidget(error) {
  let w = new ListWidget()
  let errorMessage = error instanceof Error ? error.message : String(error);
  let errorTxt = w.addText(errorMessage)
  errorTxt.font = Font.mediumSystemFont(12)
  errorTxt.textColor = getColor("alert");
  errorTxt.textOpacity = 1.0
  w.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000); //10 minutes
  return w
}

function createNoDeparturesWidget(data) {
  let w = new ListWidget()
  w.backgroundColor = getColor("bg", "No departures");
  let noDeparturesTxt = w.addText("Inga avgångar närmaste 3 timmar");
  noDeparturesTxt.font = Font.regularSystemFont(14)
  noDeparturesTxt.textColor = getColor("fg", "No departures");
  noDeparturesTxt.textOpacity = 1.0
  w.refreshAfterDate = new Date(Date.now() + 90 * 60 * 1000); //90 minutes

  w.addSpacer(6)
  // Traffic info
  try {
    if (!config.runsInAccessoryWidget || config.widgetFamily == "accessoryRectangular") {
      let trafficInfoStr = data.trafficInfo.join(", ");

      if (trafficInfoStr.length > 0) {
        addTrafficInfo(w, data.trafficInfo, "No departures", 3);
        w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000); //15 minutes
      }
    }
  } catch (error) {
    console.error("Error getting traffic info: " + error);
  }

  return w
}

function createTrafficInfoWidget(trafficInfo) {
  let w = new ListWidget()
  var status = "";

  if (trafficInfo.length > 0) {
    status = "Minor deviation";
    w.backgroundColor = getColor("bg", "Minor deviation");
    let trafficInfoTxt = w.addText("Störningar");
    trafficInfoTxt.font = Font.boldSystemFont(12)
    trafficInfoTxt.textColor = getColor("fg", status);
    trafficInfoTxt.textOpacity = 1.0
    w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000); //60 minutes
  } else {
    w.backgroundColor = getColor("bg");
    //add icon
    let trafficInfoStack = w.addStack()
    let trafficInfoSymbol = SFSymbol.named("hand.thumbsup")
    trafficInfoSymbol.applyFont(Font.regularSystemFont(14))
    let trafficInfoImg = trafficInfoStack.addImage(trafficInfoSymbol.image)
    trafficInfoImg.imageSize = new Size(12, 12)
    trafficInfoImg.tintColor = getColor("fg", status)
    trafficInfoStack.addSpacer(3);

    let trafficInfoTxt = trafficInfoStack.addText("Normal trafik");
    trafficInfoTxt.font = Font.regularSystemFont(12)
    trafficInfoTxt.textColor = getColor("fg", status);
    trafficInfoTxt.textOpacity = 1.0
    w.refreshAfterDate = new Date(Date.now() + 60 * 60 * 1000); //60 minutes
  }
  w.addSpacer(6)
  // Traffic info
  try {
    if (!config.runsInAccessoryWidget || config.widgetFamily == "accessoryRectangular") {
      let trafficInfoStr = trafficInfo.join(", ");

      if (trafficInfoStr.length > 0) {
        addTrafficInfo(w, trafficInfo, status, 3);
        w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000); //15 minutes
      }
    }
  } catch (error) {
    console.error("Error getting traffic info: " + error);
  }

  return w
}

async function createNextTrainWidget(data) {
  let w = new ListWidget()
  w.url = data.nextTrain.WebLink;
  w.backgroundColor = getColor("bg", data.status);

  const timeToPlannedDeparture = data.nextTrain.PlannedDepartureTime - Date.now();
  const canShowRefresh = !config.runsInAccessoryWidget && typeof w.addRefreshButton === "function";
  const showRefresh = canShowRefresh && timeToPlannedDeparture > 0 && timeToPlannedDeparture < 20 * 60 * 1000;
  const showStation = !config.runsInAccessoryWidget && !(config.widgetFamily == "small" && data.nextTrain.Deviations.length > 0 && data.trafficInfo.length > 0);
  if (showStation || canShowRefresh) {
    let header = w.addStack();
    if (canShowRefresh) header.size = new Size(0, 32);
    header.centerAlignContent();
    if (showStation) {
      let stationTxt = header.addText(shortenString(data.nextTrain.DepartureStation, 30));
      stationTxt.font = Font.regularRoundedSystemFont(12);
      stationTxt.textColor = getColor("fg", data.status);
      stationTxt.textOpacity = 0.5;
      if (canShowRefresh) stationTxt.lineLimit = 1;
    }
    header.addSpacer();
    if (showRefresh) header.addRefreshButton("↻");
  }

  // Add spacer above content to center it vertically.
  w.addSpacer()

  addTrainInfo(w, data.nextTrain, data.status);

  if (["large", "extraLarge"].includes(config.widgetFamily) &&data.nextNextTrain != null) {
    w.addSpacer(10);
    addTrainInfo(w, data.nextNextTrain, data.status);
  }

  // Traffic info
  if ((!config.runsInAccessoryWidget || (config.widgetFamily == "accessoryRectangular" && data.nextTrain.Deviations.length == 0)) && data.trafficInfo.length > 0) {
    addTrafficInfo(w, data.trafficInfo, data.status);
  }
  
  // Add spacing below content to center it vertically.
  w.addSpacer()

  // Set refresh rate
  var refreshInMinutes = 10; //default to 10 minutes
  if (data.nextTrain.ExpectedDepartureTime - new Date() < 10 * 60 * 1000) {
    //less than 10 minutes to next departure
    refreshInMinutes = 0.5;
  } else if (data.nextTrain.Status != "On time") {
    //not on time
    refreshInMinutes = 1;
  } else if (data.nextTrain.ExpectedDepartureTime - new Date() < 30 * 60 * 1000) {
    //less than 30 minutes to next departure
    refreshInMinutes = 3;
  } else if (data.nextTrain.ExpectedDepartureTime - new Date() < 60 * 60 * 1000) {
    //less than 1 hour to next departure
    refreshInMinutes = 6;
  }

  w.refreshAfterDate = new Date(Date.now() + refreshInMinutes * 60 * 1000);
  console.log("Refresh in " + refreshInMinutes + " minutes");
  return w
}


function addTrainInfo(w, train, status) {
  // Tåginfo
  let trainStack = w.addStack()
  if (config.runsInAccessoryWidget) {

    let trainSymbol = SFSymbol.named("tram.fill")
    trainSymbol.applyFont(Font.mediumSystemFont(10))
    let trainImg = trainStack.addImage(trainSymbol.image)
    trainImg.imageSize = new Size(10, 10)
    trainImg.tintColor = getColor("fg", status);
  
    trainStack.addSpacer(2);
    var trainStr = train.AdvertisedTrainIdent + " mot " + shortenString(train.DestinationStation || "", 14);
  } else {
    var trainStr = train.Product + " " + train.AdvertisedTrainIdent + " mot " + (train.DestinationStation || "");
  }

  let trainTxt = trainStack.addText(trainStr)
  trainTxt.font = config.runsInAccessoryWidget ? Font.mediumSystemFont(10) : Font.mediumSystemFont(12);
  trainTxt.textColor = getColor("fg", status);
  trainTxt.textOpacity = 0.9;
  
  w.addSpacer(6)
  // Time information

  if (train.Delay == null) {
    let awaitTimeTxt = w.addText("Invänta tid")
    awaitTimeTxt.font = Font.boldSystemFont(16)
    awaitTimeTxt.textColor = getColor("alert", status);
  } else if (train.ExpectedDepartureTime - new Date() < 1 * 60 * 1000) {
    let departingTxt = w.addText("Avgår nu")
    departingTxt.font = Font.boldSystemFont(16)
    departingTxt.textColor = getColor("fg", status);
  } else if (train.ExpectedDepartureTime - new Date() < 60 * 60 * 1000) {
    let timeStack = w.addStack()
    let countdown = timeStack.addDate(train.ExpectedDepartureTime)
    countdown.applyRelativeStyle();
    countdown.font = Font.boldSystemFont(16)
    countdown.textColor = getColor("fg", status);
  } else {
    let timeStack = w.addStack()
    let countdown = timeStack.addDate(train.ExpectedDepartureTime)
    countdown.applyTimeStyle();
    countdown.font = Font.boldSystemFont(16)
    countdown.textColor = getColor("fg", status);
  }

  w.addSpacer(4);

  // Departure details
  if (!config.runsInAccessoryWidget) {
    let departureStack = w.addStack()
    let platformPrefixTxt = departureStack.addText("Spår ")
    platformPrefixTxt.font = Font.mediumSystemFont(12)
    platformPrefixTxt.textColor = getColor("fg", status);
    platformPrefixTxt.textOpacity = 0.9;

    let platformTrackTxt = departureStack.addText(train.TrackAtLocation)
    platformTrackTxt.font = train.TrackChanged ? Font.boldSystemFont(12) : Font.mediumSystemFont(12);
    platformTrackTxt.textColor = train.TrackChanged ? getColor("alert", status) : getColor("fg", status);
    platformTrackTxt.textOpacity = 0.9;

    if (train.Delay > 0) {
      let nytidTxt = departureStack.addText(", ny tid ")
      nytidTxt.font = Font.mediumSystemFont(12)
      nytidTxt.textColor = getColor("fg", status);
      nytidTxt.textOpacity = 0.9;
      let delayTime = departureStack.addDate(train.ExpectedDepartureTime)
      delayTime.applyTimeStyle();
      delayTime.font = Font.boldSystemFont(12)
      delayTime.textColor = getColor("alert", status);
      delayTime.textOpacity = 0.9;

      if (["medium", "large", "extraLarge"].includes(config.widgetFamily)) {
        let delayText = departureStack.addText(" (" + train.Delay + " min försenad)")
        delayText.font = Font.mediumSystemFont(12)
        delayText.textColor = getColor("fg", status);
        delayText.textOpacity = 0.9;
      }
    }

  } else {
    if (config.widgetFamily == "accessoryRectangular" && train.Delay > 0) {
      let delayStack = w.addStack()
      let nytidTxt = delayStack.addText("Ny tid")
      nytidTxt.font = Font.mediumSystemFont(12)
      nytidTxt.textColor = getColor("fg", status);
      nytidTxt.textOpacity = 0.9;
      delayStack.addSpacer(2)
      let delayTime = delayStack.addDate(train.ExpectedDepartureTime)
      delayTime.applyTimeStyle();
      delayTime.font = Font.boldSystemFont(12)
      delayTime.textColor = getColor("alert", status);
      delayTime.textOpacity = 0.9;
    }
  }

  w.addSpacer(6)
  // Deviations
  if ((!config.runsInAccessoryWidget || (config.widgetFamily == "accessoryRectangular")) && train.Deviations.length > 0) {
    let deviationStack = w.addStack()
    let warningSymbol = SFSymbol.named("exclamationmark.triangle")
    warningSymbol.applyFont(Font.mediumSystemFont(14))
    let warningImg = deviationStack.addImage(warningSymbol.image)
    warningImg.imageSize = new Size(12, 12)
    warningImg.tintColor = getColor("alert", status);
    deviationStack.addSpacer(4)
    let deviationsTxt = deviationStack.addText(train.Deviations.join(", "))
    deviationsTxt.font = Font.mediumSystemFont(12)
    deviationsTxt.textColor = getColor("alert", status);
    deviationsTxt.textOpacity = 0.9
  }

}

function addTrafficInfo(w, trafficInfo, status, approxRows = 1) {
  let trafficInfoStack = w.addStack()
  let infoSymbol = SFSymbol.named("info.circle")
  infoSymbol.applyFont(Font.regularSystemFont(14))
  let infoImg = trafficInfoStack.addImage(infoSymbol.image)
  infoImg.imageSize = new Size(12, 12)
  infoImg.tintColor = getColor("fg", status);
  trafficInfoStack.addSpacer(4)

  //cases
  var maxLength = 30;
  if (config.runsInAccessoryWidget) {
    maxLength = 25;
  } else if (["medium", "large", "extraLarge"].includes(config.widgetFamily)) {
    maxLength = 70;
  }
  maxLength = approxRows * Math.max(maxLength/trafficInfo.length, 10);

  let trafficInfoTxt = trafficInfoStack.addText(trafficInfo.map(message => shortenString(message, maxLength)).join(", "))
  trafficInfoTxt.font = Font.regularSystemFont(12)
  trafficInfoTxt.textColor = getColor("fg", status);
  trafficInfoTxt.textOpacity = 1.0
}