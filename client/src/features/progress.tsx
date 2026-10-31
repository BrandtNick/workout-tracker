import React from 'react';
import {useQuery} from '@tanstack/react-query';
import {Box, Heading, Select, SimpleGrid, Spinner, Text} from '@chakra-ui/react';
import {CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import {activityNames, durationLabel, ProgressData, request} from './api';
import {ErrorNotice, Page, SectionTitle} from './ui';
import {tones} from './palette';

export const Progress = () => {
  const query = useQuery({queryKey: ['progress'], queryFn: () => request<ProgressData>('/progress')});
  const [exerciseName, setExerciseName] = React.useState('');
  if (query.isLoading) return <Page><Spinner /></Page>;
  if (query.isError || !query.data) return <Page><ErrorNotice error={query.error} /></Page>;
  const {strength, cardio} = query.data;
  const exercise = strength.find(e => e.name === exerciseName) || strength[0];
  return <Page>
    <Heading size='xl'>Your progress</Heading>
    <Text color={tones.muted} mt='3'>Completed workouts, measured over time.</Text>
    <Box mt='9' borderTop='1px solid' borderColor={tones.border} pt='6'>
      <SectionTitle>Strength</SectionTitle>
      {!exercise ? <Text color={tones.muted} mt='4'>Complete your first strength workout to see your exercise history here.</Text> : <>
        <Select aria-label='Exercise progress' value={exercise.name} onChange={event => setExerciseName(event.target.value)} maxWidth='360px' mt='5' borderRadius='4px' borderColor={tones.border}>
          {strength.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
        </Select>
        <SimpleGrid columns={2} gap='5' my='6'>
          <Box><Text color={tones.label}>Heaviest completed set</Text><Text fontSize='2xl' fontWeight='bold' mt='1'>{exercise.bestWeight === null ? 'Not recorded' : <>{exercise.bestWeight} <Box as='span' color={tones.muted}>kg</Box></>}</Text></Box>
          <Box><Text color={tones.label}>Completed sets</Text><Text fontSize='2xl' fontWeight='bold' mt='1'>{exercise.totalSets}</Text></Box>
        </SimpleGrid>
        <Text color={tones.muted} fontSize='sm' mb='4'>Heaviest set per exercise entry. Reps are included when you inspect a point.</Text>
        {exercise.history.length === 0 ? <Text color={tones.muted}>Loads were not recorded for these historical sets. Their rep counts are preserved in the workout details.</Text> : <Box width='100%' height='300px'>
          <ResponsiveContainer><LineChart data={exercise.history} margin={{top: 10, right: 20, bottom: 10, left: 0}}>
            <CartesianGrid stroke={tones.border} vertical={false} strokeDasharray='4 4' />
            <XAxis dataKey='timestamp' stroke={tones.date} minTickGap={45} tickFormatter={value => new Date(value).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'})} tick={{fontSize: 12}} />
            <YAxis width={64} stroke={tones.date} domain={['dataMin - 5', 'dataMax + 5']} tickFormatter={value => `${value} kg`} tick={{fontSize: 12}} />
            <Tooltip contentStyle={{background: '#0b1e2e', borderColor: tones.border, borderRadius: 4}}
              labelFormatter={value => new Date(String(value)).toLocaleDateString('en-GB')}
              formatter={(value, _name, item) => [`${value} kg × ${item.payload.reps} reps`, 'Best set']} />
            <Line type='monotone' dataKey='weight' stroke={tones.blue} strokeWidth={2.5} dot={{r: 3}} activeDot={{r: 6, fill: tones.amber}} isAnimationActive={false} />
          </LineChart></ResponsiveContainer>
        </Box>}
      </>}
    </Box>
    <Box mt='9' borderTop='1px solid' borderColor={tones.border} pt='6'>
      <SectionTitle>Cardio totals</SectionTitle>
      <SimpleGrid columns={{base: 1, md: 2, lg: 4}} gap='6' mt='5'>
        {(Object.keys(activityNames) as (keyof typeof activityNames)[]).map(activity => <Box key={activity} py='4'>
          <Heading size='sm' color={tones.heading}>{activityNames[activity]}</Heading>
          <Text fontSize='2xl' fontWeight='bold' mt='3'>{activity === 'conditioning' ? cardio[activity].sessions : cardio[activity].km.toFixed(1)} <Box as='span' color={tones.muted} fontSize='md'>{activity === 'conditioning' ? 'sessions' : 'km logged'}</Box></Text>
          <Text color={tones.date} mt='2'>{durationLabel(cardio[activity].seconds)} recorded · {cardio[activity].sessions} sessions</Text>
          {cardio[activity].missingDuration > 0 && <Text color={tones.muted} fontSize='xs' mt='1'>{cardio[activity].missingDuration} sessions have no recorded duration</Text>}
        </Box>)}
      </SimpleGrid>
    </Box>
  </Page>;
};
