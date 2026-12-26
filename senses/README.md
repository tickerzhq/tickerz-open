# Senses

Counts from things that are not numbers until someone counts them. One line a day each, made by [`count.py`](count.py) in [this repo's daily job](../.github/workflows/senses.yml). No key.

| File | What a day is | Source |
| --- | --- | --- |
| [`bolt.csv`](bolt.csv) | Lightning flashes in every file the lightning camera on GOES-19 posted for the UTC day | [NOAA GOES on AWS](https://registry.opendata.aws/noaa-goes/), open to the public and free to use |
| [`hum.csv`](hum.csv) | How fast the ground moves under station CI.USC in Los Angeles, in nanometres a second | [Southern California Earthquake Data Center](https://registry.opendata.aws/southern-california-earthquakes/), free to use and display. Cite [SCEDC](https://doi.org/10.7909/C3WD3xH1) and [SCSN](https://doi.org/10.7914/SN/CI) |
| [`london.csv`](london.csv) | Vehicles in view for every 100 pictures from London's traffic cameras | Powered by [TfL Open Data](https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service). Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights 2019 |
| [`london-looks.csv`](london-looks.csv) | The five looks a day `london.csv` is made of | The same |
| [`snow.csv`](snow.csv) | River cameras looking at snow or ice at noon, for every 100 on a fixed list | [USGS river cameras](https://apps.usgs.gov/hivis/), public domain |
| [`whale.csv`](whale.csv), [`whale-months.csv`](whale-months.csv) | The sound power at the pitch of blue whale song, as a multiple of the deep sea around it, a day and a month | [MBARI Pacific Ocean Sound Recordings](https://registry.opendata.aws/pacific-sound/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [`rover-months.csv`](rover-months.csv) | Metres Curiosity and Perseverance drove on Mars in a month | NASA/JPL-Caltech, [Curiosity](https://mars.nasa.gov/maps/location/?mission=Curiosity) and [Perseverance](https://mars.nasa.gov/maps/location/?mission=M20) drive files |

## The rules

- **Lightning.** The camera posts one file every 20 seconds, 4,320 a day. A day counts every flash in every file. A day with fewer than 4,277 files is left out. The camera faces the Americas and the Atlantic, misses some flashes and reports some that are not there: [NOAA's test of April 2025 to February 2026](https://www.ospo.noaa.gov/operations/goes/product-quality-overview/ps-pvr/goes-19/GLM/Full/GLM19_GLM_L2_Full_Validation_Review_Presentation_20260401.pdf) put flashes seen at 82% and false ones at 4%, and says faulty pixels were adding false ones.
- **The hum.** The root mean square speed of the ground, up and down, between 4 and 14 hertz, for each minute from 8 am to 4 pm in Los Angeles. The day is the median minute. That is the band [a 2020 study in Science](https://www.science.org/doi/10.1126/science.abd2438) used to watch cities go quiet. A day with minutes missing waits three days for them, then stands if at least 432 of its 480 are in. The day the recorder was changed, December 16 2026, is left out, and the job stops if the network lists a newer recorder. It is one instrument, not the city.
- **London.** Five looks a day, at 11:00, 12:00, 13:00, 14:00 and 15:00 UTC, always in daylight. Each look opens every camera's newest picture, drops any older than 20 minutes and any shown on two cameras, and counts cars, vans, buses, trucks and motorcycles with [D-FINE](https://github.com/Peterande/D-FINE), an open model, in [this copy](https://huggingface.co/onnx-community/dfine_s_coco-ONNX). Parked vehicles count too, and small or hidden ones are missed, so it says how the day compares with others, not how many vehicles London has. How far to trust it: on December 24 2026 the same rule was run on 480 pictures from 32 Finnish road cameras that stand beside road counters. Over all the cameras it rose and fell with the counters, hour by hour (correlation 0.92 from 5:00 to 19:59 UTC, 0.98 over the five daylight hours). It got the size of the swings wrong: as a guess at each hour's share of the day it was no better than calling every hour equal, and worse than the counters' own numbers from the day before. At a single camera in daylight the link was weak (0.19). So it says busier or quieter, over many cameras, and is for reading, not for settling anything.

- **Snow.** 697 cameras the US Geological Survey points at rivers, all put up before October 2025: [the list](snow-cameras.csv). Each is read once a day, the first picture in its own noon hour. An open vision model ([CLIP](https://github.com/openai/CLIP), MIT, in [this copy](https://huggingface.co/Xenova/clip-vit-base-patch32)) places the picture on [a line](snow-line.json) from bare ground to snow, and a cutoff decides. A frozen river counts. A day needs three in four of the cameras. How far to trust it: the cutoff was set on December 24 2026 and then tried on 11 other days from November 2025 to December 2026, against [NOAA's daily snow map](https://nsidc.org/data/g02156). Camera by camera the two agreed 91 times in 100, over 6,133 pictures. Day by day the share of snowy cameras rose and fell with the map (correlation 1.0), about 3 points apart. In July it saw none. Some of the difference is river ice, which the map leaves out. A quarter of the list is in Wisconsin, so this is the cameras' view, not the country's. USGS keeps the pictures, so any day can be counted again.
- **The whales.** One hydrophone 891 metres down off Monterey Bay, California. Blue whales sing one low note there from summer to winter, and it has been getting lower for years, so the count follows [the institute's own line for its pitch](https://docs.mbari.org/pacific-sound/notebooks/bluewhales/classify/blueB/PacificSoundBlueBCallIndex/), 43.7 hertz in 2016 and 41.3 in late 2026. It compares the sound at that pitch with the sound 6.5 hertz above and below it, for one minute in every fifteen. The day is the median minute, so one passing ship cannot make it or drown it. 1 means no song stands out. It measures song, not whales: one close whale and many far ones can sound the same. A month is its median day and needs 20 of them. It starts on April 10 2025, with the microphone in use now. MBARI has had three there. In the same quiet spring months the second, 2017 to 2024, usually had 10 to 20 decibels more background sound than the others, enough to hide much of the song, so its years are left out rather than shown as weak ones.
- **The rovers.** Every drive in NASA's two drive files, added up by the UTC month of its Mars day. A month closes two weeks after it ends. A month with no drive is 0.

A picture is held in memory while it is counted, then dropped. No plate, face or person is read or kept. London's pictures are replaced by TfL every few minutes, so a look cannot be counted again later.

Lightning is counted from June 2026, the hum from September 2023, London from December 2026, snow from October 2025, the whales from April 2025 and the rovers from August 2012. If a count has no new line for days, the job fails.

A line on file never changes. The job fails if one would. Each day it also counts one lightning, hum, snow and whale day from the week before again, and fails if one no longer matches its line. The snow count may differ by two cameras, since the model can land a hair either side of its cutoff on another machine.

## Count a day yourself

```sh
pip install --require-hashes -r senses/requirements.txt
python senses/count.py bolt 2026-12-23   # flashes, files. Reads about 1 GB
python senses/count.py hum 2026-12-23    # nanometres a second, minutes
python senses/count.py snow 2026-01-20   # cameras in 100, cameras read, cameras with snow
python senses/count.py whale 2026-11-05  # times the sea around it, minutes
python senses/test_count.py              # the rules, no network
```
