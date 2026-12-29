# Fuel

A small web app that works out a car's fuel average (KM/L) from two photos: the pump display when you fill up, and the trip meter when the tank runs low.

It installs to the iPhone Home Screen, works offline and keeps all data on the phone.

| Check the reading | See the average | Keep a history |
|---|---|---|
| ![Fill-up screen with litres and price read from a pump photo](docs/check.png) | ![Result screen showing this tank's average](docs/result.png) | ![Home screen with the overall average and past tanks](docs/history.png) |

*Screenshots use sample data.*

## Why

Many older cars don't show fuel economy. The usual workaround is to photograph the pump, reset the trip meter, and do the division weeks later. This app does the same thing without the searching and the arithmetic.

## How it works

1. **Fill up.** Photograph the pump. The app reads the litres and price, and you confirm them.
2. **Reset the trip meter** and drive.
3. **When the fuel light comes on,** photograph the trip meter. The app divides the distance by the litres and saves the result with dates, price and cost per km.

Any number can be typed or corrected by hand. Photos are deleted from the app once the average is saved.

## Reading the display

The digit reader is written from scratch in plain JavaScript, with no OCR library or cloud service:

1. Find the lit panel by its colour, then correct the perspective.
2. Separate the digits from the background and split them into lines.
3. Match each line to evenly spaced seven-segment digits, choosing the fit that leaves the fewest pixels unexplained.
4. For pumps, use `litres × rate = price` to confirm the reading and resolve digits that are partly hidden.

If a reading can't be confirmed, the app says so and asks you to check or type it.

### Limitations

- It needs a display with a coloured backlight. Plain grey displays have to be typed in.
- Strong glare can stop a reading.
- The average assumes you refill at about the same fuel level each time. Tanks with extra fuel added can be left out of the overall average.

## Privacy

There is no server, account, analytics or third-party code. Photos and history stay in the browser's storage on the device, and the content security policy blocks requests to other sites. History can be exported to a file and restored.

## Run it locally

```sh
git clone https://github.com/HamzaKhurshid/fuel.git
cd fuel
python3 -m http.server 8000
```

Then open `http://localhost:8000`. There is no build step. To use it on a phone, host the folder on any static HTTPS host, open it in Safari and choose **Share → Add to Home Screen**.

## Project structure

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Page shell and styles |
| `app.js` | Screens, storage, backup and restore |
| `reader.js` | Display detection and digit recognition |
| `worker.js` | Runs the reader off the main thread |
| `sw.js` | Offline support. Change `VERSION` with every release |

## Status

A personal project, built for one car and one iPhone.
