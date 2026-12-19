package api

import (
	"errors"
	"strconv"
	"strings"
	"time"
)

// verificationCron is a minimal 5-field cron spec (minute, hour, day-of-month,
// month, day-of-week) evaluated in Beijing time (UTC+08:00). It supports "*", lists, ranges and
// step values, which covers the daily/weekly cadences verification suites use.
// Beijing uses a fixed UTC+08:00 offset, independent of the host timezone
// and of whether the container includes the system timezone database.
var verificationScheduleLocation = time.FixedZone("Asia/Shanghai", 8*60*60)

type verificationCron struct {
	minute, hour, dom, month, dow cronField
}

type cronField struct {
	set [64]bool
	any bool
}

func parseCronField(text string, min, max int) (cronField, error) {
	field := cronField{}
	text = strings.TrimSpace(text)
	if text == "*" || text == "?" {
		field.any = true
		return field, nil
	}
	for _, part := range strings.Split(text, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			return field, errors.New("empty list item")
		}
		step := 1
		if idx := strings.Index(part, "/"); idx >= 0 {
			parsed, err := strconv.Atoi(part[idx+1:])
			if err != nil || parsed <= 0 {
				return field, errors.New("invalid step")
			}
			step = parsed
			part = part[:idx]
		}
		lo, hi := min, max
		if part != "*" && part != "?" {
			rangeParts := strings.SplitN(part, "-", 2)
			parsed, err := strconv.Atoi(rangeParts[0])
			if err != nil || parsed < min || parsed > max {
				return field, errors.New("value out of range")
			}
			lo = parsed
			hi = parsed
			if len(rangeParts) == 2 {
				hi, err = strconv.Atoi(rangeParts[1])
				if err != nil || hi < lo || hi > max {
					return field, errors.New("invalid range")
				}
			}
		}
		for v := lo; v <= hi; v += step {
			field.set[v] = true
		}
	}
	return field, nil
}

func (f cronField) matches(v int) bool {
	return f.any || f.set[v]
}

func parseVerificationCron(spec string) (verificationCron, error) {
	fields := strings.Fields(spec)
	if len(fields) != 5 {
		return verificationCron{}, errors.New("expected 5 fields: minute hour day-of-month month day-of-week")
	}
	var cron verificationCron
	var err error
	if cron.minute, err = parseCronField(fields[0], 0, 59); err != nil {
		return cron, errors.New("minute: " + err.Error())
	}
	if cron.hour, err = parseCronField(fields[1], 0, 23); err != nil {
		return cron, errors.New("hour: " + err.Error())
	}
	if cron.dom, err = parseCronField(fields[2], 1, 31); err != nil {
		return cron, errors.New("day-of-month: " + err.Error())
	}
	if cron.month, err = parseCronField(fields[3], 1, 12); err != nil {
		return cron, errors.New("month: " + err.Error())
	}
	// 7 is an accepted alias for Sunday.
	if fields[4] == "7" {
		fields[4] = "0"
	}
	if cron.dow, err = parseCronField(fields[4], 0, 6); err != nil {
		return cron, errors.New("day-of-week: " + err.Error())
	}
	return cron, nil
}

func (c verificationCron) matches(t time.Time) bool {
	t = t.In(verificationScheduleLocation)
	if !c.minute.matches(t.Minute()) || !c.hour.matches(t.Hour()) || !c.month.matches(int(t.Month())) {
		return false
	}
	// Standard cron semantics: when both day fields are restricted, either
	// may match; otherwise both must.
	if !c.dom.any && !c.dow.any {
		return c.dom.matches(t.Day()) || c.dow.matches(int(t.Weekday()))
	}
	return c.dom.matches(t.Day()) && c.dow.matches(int(t.Weekday()))
}
